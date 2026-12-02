[![](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/c/nonogram-solver-01-run-20261202) [![](https://make.fun/badge/nonogram-solver-01-run-20261202/Avapage/makefun-nonogram-20261202/rank.svg)](https://make.fun/c/nonogram-solver-01-run-20261202) [![](https://make.fun/badge/nonogram-solver-01-run-20261202/Avapage/makefun-nonogram-20261202/reward.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)
Bounty: https://make.fun/c/nonogram-solver-01-run-20261202

# Nonogram Solver — make.fun entry

One program (`main.ts`, Node 22, no dependencies) that answers all 10
instances of a drawn nonogram set in a single run, inside the 60-second wall
budget. Practice-set score: **500,000 / 1,000,000** (5 of 10 solved:
i001–i004 and i006), against the house baseline's 200,000 (2 of 10).
Two runs on the same set write byte-identical outputs.

## How it works

- **Exact line solving by dynamic programming.** Each row and column is
  solved with a forward/backward DP over its block clues (empty-prefix
  sums make block-fit tests O(1); a difference array marks every cell
  some consistent placement fills). A cell fixed in every consistent
  placement is set; a line with no consistent placement is a
  contradiction. Lines propagate to a fixed point through a worklist.
- **Depth-first search with lookahead.** At a stuck node, the solver
  picks the line with the fewest consistent placements, tries every
  placement with propagation, keeps the survivors, fixes whatever all
  survivors agree on, and only branches when they disagree. If a line
  has too many placements to enumerate, it branches on a single unknown
  cell of that line instead.
- **Deterministic work budgets, never the clock.** Search is capped by
  counting `propagate` calls (1,200 per instance, 4,000 for the whole
  set), so the two graded executions always agree and the run stays
  well inside the 60 s wall (~15 s on the practice set).

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Each instance is read from `<input>/<id>/puzzle.txt` and answered as
`<output>/<id>/solution.txt`: one line per row, `#` filled and `.` empty.
An instance the search cannot finish inside its budget is still answered
in the stated format (unknown cells written `.`), so the entry always
passes the format gate.
