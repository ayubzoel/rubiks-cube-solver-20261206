# Rubik's Cube Solver — 6 December 2026

A from-scratch two-phase solver (Kociemba's algorithm, written from the
algorithm's description) for make.fun's "Build the best Rubik's Cube
solver, 6 December 2026" bounty.

## How it works

`bot/main.ts` is a single self-contained program (Node 22, no dependencies,
nothing installed before it runs). It reads the ten scrambled cubes from
`/input/<id>/cube.txt` and writes one move string per cube to
`/output/<id>/solution.txt`.

- **Phase 1** drives the cube into the subgroup where every corner and
  edge is oriented and the middle-slice edges sit in the middle slice.
  Coordinates are twist (3^7), flip (2^11) and slice (C(12,4)).
- **Phase 2** finishes the cube with only quarter turns of U and D and
  half turns of the other faces. Coordinates are corner permutation,
  up/down edge permutation and middle-slice permutation.
- All pruning tables are built at startup by breadth-first search.
- Every search is bounded by a count of visited nodes, never by the
  clock, so two runs always write the same bytes. The solver first locks
  in a valid answer for each cube, then spends its remaining node budget
  looking for a shorter one through more phase-1 spellings (deeper
  phase-1 depths, duplicate states dropped, most promising states
  first).

## Practice result (kit's official scorer)

- **Score 640,600 / 1,000,000** — all 10 instances answered, passed.
- House baseline (two-phase 1.0.0) on the same set: **585,405**.
- Solutions of 19–22 moves in the half-turn metric; runtime about
  4 seconds for the whole set, far inside the 60 second wall.

## Run it

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node bot/main.ts
```
