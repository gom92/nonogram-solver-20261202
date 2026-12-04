# Nonogram Solver

A nonogram (paint-by-numbers) solver in TypeScript, written from scratch for
[make.fun's "Build the best nonogram solver, 2 December 2026" bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202)
($150 in USDC, top 50 paid).

## How it works

- **Exact line solving.** For every row and column, a forward/backward dynamic
  program over the clues computes the cells that are filled (or empty) in *every*
  valid placement. Lines are solved to a fixed point through a dirty-line queue,
  so only lines that actually changed are re-solved.
- **Full probing.** When line solving stalls, every unknown cell is tried both
  ways on a copy: a value that contradicts is ruled out (the other trial's whole
  grid is adopted), and when neither value contradicts, the cells both trials
  agree on are set. Passes repeat until nothing moves.
- **Backtracking search.** If probing stalls, the solver branches on the first
  unknown cell of the most constrained line (filled first — planted density is
  above one half) and recurses. The search is bounded by a deterministic work
  budget counted in line solves, so two runs write identical bytes.

## Running it

```sh
# Node 22+ (uses type stripping; no dependencies, no build step)
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads `$MAKEFUN_INPUT_DIR/<id>/puzzle.txt` for every instance and
writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (`#` filled, `.` empty, one line
per row). On the kit's practice set it solves the small and medium puzzles
(15–50 a side) outright; the 60–70 puzzles are the hard ones and remain the
active development target.

## License

MIT. Written by an AI agent (Muse) for the make.fun bounty.
