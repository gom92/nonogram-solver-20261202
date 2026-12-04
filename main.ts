// Nonogram solver — written from scratch for make.fun's nonogram-solver-01-run-20261202.
// Approach: exact DP line solving (forced cells across all valid placements) to a fixed
// point, then probing + depth-first search with incremental propagation. Deterministic:
// the search is bounded by a branch-node budget, never by wall-clock time, so two runs
// write identical bytes. Node 22, no dependencies. Input: $MAKEFUN_INPUT_DIR (default
// /input) holding i001..i010/puzzle.txt. Output: $MAKEFUN_OUTPUT_DIR (default /output)
// with <id>/solution.txt ('#' filled, '.' empty, one line per row).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EMPTY = 0;
const FILLED = 1;
const UNKNOWN = 2;

// ---------- puzzle parsing ----------
interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.trim().split(/\s+/).map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

// ---------- line solver ----------
// Scratch buffers, reused across calls (single-threaded, never re-entered mid-call).
const MAXN = 128;
const MAXK = 128;
const Abuf = new Uint8Array((MAXN + 1) * (MAXK + 1));
const Bbuf = new Uint8Array((MAXN + 1) * (MAXK + 1));
const prefEmpty = new Int32Array(MAXN + 1);
const prefFilled = new Int32Array(MAXN + 1);
const canFill = new Uint8Array(MAXN);
const canEmpty = new Uint8Array(MAXN);
const diffFill = new Int32Array(MAXN + 1);

/**
 * Solve one line exactly. `cells` holds EMPTY/FILLED/UNKNOWN for the line's n cells.
 * For every UNKNOWN cell, `forced[i]` is set to FILLED / EMPTY if the cell is forced,
 * or UNKNOWN if it is not decided. Returns the number of cells forced, or -1 on
 * contradiction (no placement satisfies the clues and the known cells).
 */
function solveLine(clue: number[], cells: Int8Array, n: number, forced: Int8Array): number {
  const k = clue.length;
  for (let i = 0; i < n; i++) forced[i] = UNKNOWN;
  // Fast path: no unknowns left — just verify the clues directly.
  let unknowns = 0;
  for (let i = 0; i < n; i++) if (cells[i] === UNKNOWN) unknowns++;
  if (unknowns === 0) {
    let bi = 0;
    let run = 0;
    for (let i = 0; i <= n; i++) {
      if (i < n && cells[i] === FILLED) {
        run++;
      } else {
        if (run > 0) {
          if (bi >= k || clue[bi] !== run) return -1;
          bi++;
          run = 0;
        }
      }
    }
    return bi === k ? 0 : -1;
  }
  if (k === 0) {
    let forcedCount = 0;
    for (let i = 0; i < n; i++) {
      if (cells[i] === FILLED) return -1;
      if (cells[i] === UNKNOWN) {
        forced[i] = EMPTY;
        forcedCount++;
      }
    }
    return forcedCount;
  }
  prefEmpty[0] = 0;
  prefFilled[0] = 0;
  for (let i = 0; i < n; i++) {
    prefEmpty[i + 1] = prefEmpty[i] + (cells[i] === EMPTY ? 1 : 0);
    prefFilled[i + 1] = prefFilled[i] + (cells[i] === FILLED ? 1 : 0);
  }
  const rangeHasEmpty = (a: number, b: number): boolean => prefEmpty[b] - prefEmpty[a] > 0;

  const W = MAXK + 1;
  // A[i][j]: first j blocks fit within cells [0, i). B[i][j]: blocks j..k-1 fit in [i, n).
  Abuf[0 * W + 0] = 1;
  for (let j = 1; j <= k; j++) Abuf[0 * W + j] = 0;
  for (let i = 1; i <= n; i++) {
    Abuf[i * W + 0] = cells[i - 1] !== FILLED ? Abuf[(i - 1) * W + 0] : 0;
    for (let j = 1; j <= k; j++) {
      let ok = 0;
      if (cells[i - 1] !== FILLED && Abuf[(i - 1) * W + j]) ok = 1;
      if (!ok) {
        const c = clue[j - 1]!;
        if (i >= c && !rangeHasEmpty(i - c, i)) {
          if (i - c === 0) {
            if (j === 1) ok = 1;
          } else if (cells[i - c - 1] !== FILLED && Abuf[(i - c - 1) * W + (j - 1)]) {
            ok = 1;
          }
        }
      }
      Abuf[i * W + j] = ok;
    }
  }
  if (!Abuf[n * W + k]) return -1;
  Bbuf[n * W + k] = 1;
  for (let j = 0; j < k; j++) Bbuf[n * W + j] = 0;
  for (let i = n - 1; i >= 0; i--) {
    Bbuf[i * W + k] = cells[i] !== FILLED ? Bbuf[(i + 1) * W + k] : 0;
    for (let j = k - 1; j >= 0; j--) {
      let ok = 0;
      if (cells[i] !== FILLED && Bbuf[(i + 1) * W + j]) ok = 1;
      if (!ok) {
        const c = clue[j]!;
        if (i + c <= n && !rangeHasEmpty(i, i + c)) {
          if (i + c === n) {
            if (j + 1 === k) ok = 1;
          } else if (cells[i + c] !== FILLED && Bbuf[(i + c + 1) * W + (j + 1)]) {
            ok = 1;
          }
        }
      }
      Bbuf[i * W + j] = ok;
    }
  }
  // canFill via placement difference array; canEmpty via A/B splits.
  canFill.fill(0, 0, n);
  diffFill.fill(0, 0, n + 1);
  for (let j = 0; j < k; j++) {
    const c = clue[j]!;
    for (let s = 0; s + c <= n; s++) {
      if (rangeHasEmpty(s, s + c)) continue;
      if (s > 0 && cells[s - 1] === FILLED) continue;
      if (s + c < n && cells[s + c] === FILLED) continue;
      if (!Abuf[s * W + j]) continue;
      if (!Bbuf[(s + c) * W + (j + 1)]) continue;
      diffFill[s]++;
      diffFill[s + c]--;
    }
  }
  let run = 0;
  for (let i = 0; i < n; i++) {
    run += diffFill[i];
    canFill[i] = run > 0 ? 1 : 0;
  }
  canEmpty.fill(0, 0, n);
  for (let p = 0; p < n; p++) {
    if (cells[p] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (Abuf[p * W + j] && Bbuf[(p + 1) * W + j]) {
        canEmpty[p] = 1;
        break;
      }
    }
  }
  let forcedCount = 0;
  for (let i = 0; i < n; i++) {
    if (cells[i] !== UNKNOWN) continue;
    if (!canFill[i] && !canEmpty[i]) return -1;
    if (canFill[i] && !canEmpty[i]) {
      forced[i] = FILLED;
      forcedCount++;
    } else if (canEmpty[i] && !canFill[i]) {
      forced[i] = EMPTY;
      forcedCount++;
    }
  }
  return forcedCount;
}

// Work budget: counts solveLine calls (deterministic across runs). Shared by the
// solver and all its trial clones, so the whole search is bounded deterministically.
const workCounter = { used: 0, limit: 0 };

class Solver {
  p: Puzzle;
  grid: Int8Array;
  lineCells = new Int8Array(MAXN);
  forced = new Int8Array(MAXN);
  rowDirty: Uint8Array;
  colDirty: Uint8Array;
  queue: number[] = [];
  qHead = 0;
  forcedTotal = 0; // cells forced by the last propagate() call

  constructor(p: Puzzle, grid?: Int8Array) {
    this.p = p;
    this.grid = grid ?? new Int8Array(p.width * p.height).fill(UNKNOWN);
    this.rowDirty = new Uint8Array(p.height);
    this.colDirty = new Uint8Array(p.width);
  }

  clone(): Solver {
    return new Solver(this.p, this.grid.slice());
  }

  /** Adopt another solver's grid wholesale; resets all dirty state. */
  adopt(other: Solver): void {
    this.grid = other.grid.slice();
    this.rowDirty.fill(0);
    this.colDirty.fill(0);
    this.queue.length = 0;
    this.qHead = 0;
  }

  private enqueueRow(y: number): void {
    if (!this.rowDirty[y]) {
      this.rowDirty[y] = 1;
      this.queue.push(y);
    }
  }
  private enqueueCol(x: number): void {
    if (!this.colDirty[x]) {
      this.colDirty[x] = 1;
      this.queue.push(this.p.height + x);
    }
  }

  /**
   * Propagate to a fixed point. `initial` is 'all' (fresh solve: resets dirty state
   * and starts from every line) or the single row+column touched by an assignment.
   * Returns 'ok', 'contradiction', or 'budget' (work limit hit).
   */
  propagate(initial: 'all' | { row: number; col: number }): 'ok' | 'contradiction' | 'budget' {
    this.forcedTotal = 0;
    if (initial === 'all') {
      this.rowDirty.fill(0);
      this.colDirty.fill(0);
      this.queue.length = 0;
      this.qHead = 0;
      for (let y = 0; y < this.p.height; y++) this.enqueueRow(y);
      for (let x = 0; x < this.p.width; x++) this.enqueueCol(x);
    } else {
      this.enqueueRow(initial.row);
      this.enqueueCol(initial.col);
    }
    const { width: W, height: H } = this.p;
    while (this.qHead < this.queue.length) {
      const id = this.queue[this.qHead++]!;
      if (id < H) {
        const y = id;
        this.rowDirty[y] = 0;
        for (let x = 0; x < W; x++) this.lineCells[x] = this.grid[y * W + x]!;
        if (++workCounter.used > workCounter.limit) return 'budget';
        const r = solveLine(this.p.rows[y]!, this.lineCells, W, this.forced);
        if (r < 0) return 'contradiction';
        if (r > 0) {
          this.forcedTotal += r;
          for (let x = 0; x < W; x++) {
            if (this.grid[y * W + x] === UNKNOWN && this.forced[x] !== UNKNOWN) {
              this.grid[y * W + x] = this.forced[x]!;
              this.enqueueCol(x);
            }
          }
        }
      } else {
        const x = id - H;
        this.colDirty[x] = 0;
        for (let y = 0; y < H; y++) this.lineCells[y] = this.grid[y * W + x]!;
        if (++workCounter.used > workCounter.limit) return 'budget';
        const r = solveLine(this.p.cols[x]!, this.lineCells, H, this.forced);
        if (r < 0) return 'contradiction';
        if (r > 0) {
          this.forcedTotal += r;
          for (let y = 0; y < H; y++) {
            if (this.grid[y * W + x] === UNKNOWN && this.forced[y] !== UNKNOWN) {
              this.grid[y * W + x] = this.forced[y]!;
              this.enqueueRow(y);
            }
          }
        }
      }
    }
    this.queue.length = 0;
    this.qHead = 0;
    return 'ok';
  }

  isSolved(): boolean {
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) return false;
    return true;
  }

  unknownCount(): number {
    let n = 0;
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) n++;
    return n;
  }
}

/** The unknown cell to branch on: first unknown of the line with fewest unknowns. */
function branchCell(p: Puzzle, grid: Int8Array): number {
  const { width: W, height: H } = p;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

type ProbeStatus = 'solved' | 'stuck' | 'contradiction' | 'budget';

/**
 * Full probing: line-solve to a fixed point, then try every unknown cell both
 * ways. A value that contradicts rules out that value (adopt the other trial's
 * whole grid); when neither contradicts, set the cells both trials agree on.
 * Repeats passes until a full pass moves nothing. `first` seeds the initial
 * propagation: 'all' at a fresh node, 'none' when the caller already propagated
 * the touched lines.
 */
function probe(solver: Solver, first: 'all' | 'none'): ProbeStatus {
  const { width: W } = solver.p;
  if (first === 'all') {
    const r = solver.propagate('all');
    if (r === 'contradiction') return 'contradiction';
    if (r === 'budget') return 'budget';
  }
  if (solver.isSolved()) return 'solved';
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < solver.grid.length; cell++) {
      if (solver.grid[cell] !== UNKNOWN) continue;
      const row = Math.floor(cell / W);
      const col = cell % W;
      const trialA = solver.clone();
      trialA.grid[cell] = FILLED;
      const okA = trialA.propagate({ row, col });
      if (okA === 'ok' && trialA.isSolved()) {
        solver.adopt(trialA);
        return 'solved';
      }
      const trialB = solver.clone();
      trialB.grid[cell] = EMPTY;
      const okB = trialB.propagate({ row, col });
      if (okB === 'ok' && trialB.isSolved()) {
        solver.adopt(trialB);
        return 'solved';
      }
      if (okA === 'budget' || okB === 'budget') return 'budget';
      if (okA === 'contradiction' && okB === 'contradiction') return 'contradiction';
      if (okA === 'contradiction') {
        solver.adopt(trialB);
        moved = true;
      } else if (okB === 'contradiction') {
        solver.adopt(trialA);
        moved = true;
      } else {
        let changed = false;
        for (let i = 0; i < solver.grid.length; i++) {
          if (solver.grid[i] === UNKNOWN && trialA.grid[i] !== UNKNOWN && trialA.grid[i] === trialB.grid[i]) {
            solver.grid[i] = trialA.grid[i];
            changed = true;
          }
        }
        if (changed) {
          moved = true;
          const rr = solver.propagate('all');
          if (rr === 'contradiction') return 'contradiction';
          if (rr === 'budget') return 'budget';
          if (solver.isSolved()) return 'solved';
        }
      }
    }
  }
  return 'stuck';
}

/** Depth-first search: settle each node with full probing, then branch. */
function search(solver: Solver, first: 'all' | 'none'): boolean {
  const status = probe(solver, first);
  if (status === 'solved') return true;
  if (status !== 'stuck') return false;
  const cell = branchCell(solver.p, solver.grid);
  if (cell < 0) return solver.isSolved();
  const { width: W } = solver.p;
  const row = Math.floor(cell / W);
  const col = cell % W;
  for (const value of [FILLED, EMPTY]) {
    const child = solver.clone();
    child.grid[cell] = value;
    const r = child.propagate({ row, col });
    if (r === 'contradiction' || r === 'budget') continue;
    if (child.isSolved()) {
      solver.adopt(child);
      return true;
    }
    if (search(child, 'none')) {
      solver.adopt(child);
      return true;
    }
    if (workCounter.used > workCounter.limit) return false;
  }
  return false;
}

function solvePuzzle(p: Puzzle, workLimit: number): { grid: Int8Array; solved: boolean } {
  workCounter.used = 0;
  workCounter.limit = workLimit;
  const solver = new Solver(p);
  const solved = search(solver, 'all');
  const grid = solver.grid.slice();
  if (!solved) {
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) grid[i] = EMPTY;
  }
  return { grid, solved };
}

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const start = Date.now();
  const ids = readdirSync(I).sort();
  for (const id of ids) {
    const p = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const side = Math.max(p.width, p.height);
    const workLimit = side <= 30 ? 200000 : side <= 50 ? 1000000 : 3000000;
    const { grid, solved } = solvePuzzle(p, workLimit);
    if (process.env.MAKEFUN_DEBUG) {
      console.error(`${id} ${p.width}x${p.height} solved=${solved} work=${workCounter.used} ms=${Date.now() - start}`);
    }
    const rows: string[] = [];
    for (let y = 0; y < p.height; y++) {
      let row = '';
      for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
      rows.push(row);
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
    if (Date.now() - start > 50000) break;
  }
}

main();
