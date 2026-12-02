// Nonogram solver — fresh implementation for nonogram-solver-01-run-20261202.
// Approach: exact line solving by dynamic programming (forward/backward passes
// over each row/column), propagated to a fixed point, then depth-first search
// branching on a cell of the most constrained line. Deterministic: budgets
// are counted in search nodes, never in wall-clock time, so two runs write
// identical bytes. Unknown cells of an unsolved puzzle are written '.'.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budgets (deterministic: counted in propagate calls, never in time).
// Per-instance and whole-set caps keep the 60 s wall safe on a harder set.
const MAX_WORK_PER_INSTANCE = Number(process.env.NONO_MAX_WORK ?? 1200);
const MAX_WORK_TOTAL = Number(process.env.NONO_MAX_WORK_TOTAL ?? 4000);
const DEBUG = process.env.NONO_DEBUG === '1';
let workTotal = 0;
let workInstance = 0;

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

// ---- Scratch buffers (reused; single-threaded) -------------------------
const MAXN = 70;
const MAXK = 36;
const fwd = new Uint8Array((MAXN + 1) * (MAXK + 1));
const bwd = new Uint8Array((MAXN + 1) * (MAXK + 1));
const cnt = new Float64Array((MAXN + 1) * (MAXK + 1));
const emptyPref = new Int32Array(MAXN + 1);
const fillDiff = new Int32Array(MAXN + 1);
const canEmptyArr = new Uint8Array(MAXN);
const canFillArr = new Uint8Array(MAXN);

// ---- Line solving by DP -----------------------------------------------
// cells: Int8Array length n of UNKNOWN/FILLED/EMPTY (mutated in place).
// clues: block lengths. Returns { changed, contradiction }.
function solveLine(cells, clues) {
  const n = cells.length;
  const k = clues.length;
  const W = k + 1;
  // prefix count of EMPTY cells, for O(1) block-fit tests
  emptyPref[0] = 0;
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
  const blockFits = (s, b) => emptyPref[s + b] - emptyPref[s] === 0;
  // fwd[i][j]: first j blocks fit in cells [0, i), separators consumed.
  fwd.fill(0, 0, (n + 1) * W);
  fwd[0] = 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= k; j++) {
      if (!fwd[i * W + j]) continue;
      if (cells[i] !== FILLED) fwd[(i + 1) * W + j] = 1;
      if (j < k) {
        const b = clues[j];
        const end = i + b;
        if (end <= n && blockFits(i, b)) {
          if (end === n) fwd[n * W + j + 1] = 1;
          else if (cells[end] !== FILLED) fwd[(end + 1) * W + j + 1] = 1;
        }
      }
    }
  }
  if (!fwd[n * W + k]) return { changed: false, contradiction: true };
  // bwd[i][j]: blocks j..k-1 fit in cells [i, n), separators consumed.
  bwd.fill(0, 0, (n + 1) * W);
  bwd[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = k; j >= 0; j--) {
      if (cells[i] !== FILLED && bwd[(i + 1) * W + j]) bwd[i * W + j] = 1;
      if (j < k) {
        const b = clues[j];
        const end = i + b;
        if (end <= n && blockFits(i, b)) {
          if (end === n) { if (bwd[n * W + j + 1]) bwd[i * W + j] = 1; }
          else if (cells[end] !== FILLED && bwd[(end + 1) * W + j + 1]) bwd[i * W + j] = 1;
        }
      }
    }
  }
  canEmptyArr.fill(0, 0, n);
  canFillArr.fill(0, 0, n);
  fillDiff.fill(0, 0, n + 1);
  // A cell can be empty if j blocks fit strictly before it, or it is the
  // separator right after a block that ends there.
  for (let j = 0; j <= k; j++) {
    for (let i = 0; i < n; i++) {
      if (fwd[i * W + j] && bwd[(i + 1) * W + j]) canEmptyArr[i] = 1;
    }
  }
  for (let j = 0; j < k; j++) {
    const b = clues[j];
    for (let s = 0; s + b <= n; s++) {
      if (!fwd[s * W + j] || !blockFits(s, b)) continue;
      const end = s + b;
      let suffixOk;
      if (end === n) suffixOk = j + 1 === k;
      else suffixOk = cells[end] !== FILLED && !!bwd[(end + 1) * W + j + 1];
      if (!suffixOk) continue;
      fillDiff[s]++; fillDiff[end]--;
      if (end < n) canEmptyArr[end] = 1;
    }
  }
  let run = 0;
  for (let i = 0; i < n; i++) {
    run += fillDiff[i];
    if (run > 0) canFillArr[i] = 1;
  }
  let changed = false;
  for (let i = 0; i < n; i++) {
    if (cells[i] !== UNKNOWN) continue;
    if (!canEmptyArr[i] && !canFillArr[i]) return { changed, contradiction: true };
    if (!canEmptyArr[i]) { cells[i] = FILLED; changed = true; }
    else if (!canFillArr[i]) { cells[i] = EMPTY; changed = true; }
  }
  return { changed, contradiction: false };
}

// Count consistent placements of a line, capped at cap+1.
function countPlacements(cells, clues, cap) {
  const n = cells.length;
  const k = clues.length;
  const W = k + 1;
  emptyPref[0] = 0;
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
  cnt.fill(0, 0, (n + 1) * W);
  cnt[0] = 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= k; j++) {
      const v = cnt[i * W + j];
      if (!v) continue;
      if (cells[i] !== FILLED) cnt[(i + 1) * W + j] = Math.min(cap + 1, cnt[(i + 1) * W + j] + v);
      if (j < k) {
        const b = clues[j];
        const end = i + b;
        if (end <= n && emptyPref[end] - emptyPref[i] === 0) {
          if (end === n) cnt[n * W + j + 1] = Math.min(cap + 1, cnt[n * W + j + 1] + v);
          else if (cells[end] !== FILLED) cnt[(end + 1) * W + j + 1] = Math.min(cap + 1, cnt[(end + 1) * W + j + 1] + v);
        }
      }
    }
  }
  return cnt[n * W + k];
}

// Enumerate all consistent placements of a line (arrays of filled indexes).
function enumPlacements(cells, clues, out, start, j, chosen) {
  const n = cells.length;
  const k = clues.length;
  if (j === k) {
    for (let t = start; t < n; t++) if (cells[t] === FILLED) return;
    out.push(chosen.slice());
    return;
  }
  const b = clues[j];
  let rest = 0;
  for (let m = j + 1; m < k; m++) rest += clues[m] + 1;
  for (let s = start; s + b + rest <= n; s++) {
    let ok = true;
    for (let t = start; t < s; t++) if (cells[t] === FILLED) { ok = false; break; }
    if (!ok) continue;
    for (let t = s; t < s + b; t++) if (cells[t] === EMPTY) { ok = false; break; }
    if (!ok) continue;
    if (s + b < n && cells[s + b] === FILLED) continue;
    for (let t = s; t < s + b; t++) chosen.push(t);
    enumPlacements(cells, clues, out, s + b + 1, j + 1, chosen);
    chosen.length -= b;
  }
}

// ---- Puzzle-level propagation + search ---------------------------------
function propagate(puzzle, grid) {
  if (workInstance >= MAX_WORK_PER_INSTANCE || workTotal >= MAX_WORK_TOTAL) return 'contradiction';
  workInstance++; workTotal++;
  const { width, height, rows, cols } = puzzle;
  const rowQ = new Uint8Array(height).fill(1);
  const colQ = new Uint8Array(width).fill(1);
  const line = new Int8Array(Math.max(width, height));
  let guard = 0;
  while (true) {
    let anyDirty = false;
    for (let y = 0; y < height; y++) {
      if (!rowQ[y]) continue;
      rowQ[y] = 0; anyDirty = true;
      for (let x = 0; x < width; x++) line[x] = grid[y * width + x];
      const r = solveLine(line.subarray(0, width), rows[y]);
      if (r.contradiction) return 'contradiction';
      if (r.changed) {
        for (let x = 0; x < width; x++) {
          if (grid[y * width + x] !== line[x]) { grid[y * width + x] = line[x]; colQ[x] = 1; }
        }
      }
    }
    for (let x = 0; x < width; x++) {
      if (!colQ[x]) continue;
      colQ[x] = 0; anyDirty = true;
      for (let y = 0; y < height; y++) line[y] = grid[y * width + x];
      const r = solveLine(line.subarray(0, height), cols[x]);
      if (r.contradiction) return 'contradiction';
      if (r.changed) {
        for (let y = 0; y < height; y++) {
          if (grid[y * width + x] !== line[y]) { grid[y * width + x] = line[y]; rowQ[y] = 1; }
        }
      }
    }
    if (!anyDirty) break;
    if (++guard > 10000) return 'contradiction';
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

function solvePuzzle(puzzle) {
  const { width, height } = puzzle;
  const grid = new Int8Array(width * height);
  workInstance = 0;
  const line = new Int8Array(Math.max(width, height));

  // Pick the branching line: among the lines with the fewest unknown cells,
  // the one with the fewest consistent placements (capped at 65).
  function pickBranch(g) {
    const scored = [];
    for (let y = 0; y < height; y++) {
      let u = 0;
      for (let x = 0; x < width; x++) if (g[y * width + x] === UNKNOWN) u++;
      if (u > 0) scored.push({ isRow: true, index: y, unk: u });
    }
    for (let x = 0; x < width; x++) {
      let u = 0;
      for (let y = 0; y < height; y++) if (g[y * width + x] === UNKNOWN) u++;
      if (u > 0) scored.push({ isRow: false, index: x, unk: u });
    }
    if (scored.length === 0) return null;
    scored.sort((a, b) => a.unk - b.unk);
    let best = null;
    for (const c of scored) {
      let n;
      if (c.isRow) {
        for (let x = 0; x < width; x++) line[x] = g[c.index * width + x];
        n = countPlacements(line.subarray(0, width), puzzle.rows[c.index], 64);
      } else {
        for (let y = 0; y < height; y++) line[y] = g[y * width + c.index];
        n = countPlacements(line.subarray(0, height), puzzle.cols[c.index], 64);
      }
      if (!best || n < best.count || (n === best.count && c.unk < best.unk)) {
        best = { isRow: c.isRow, index: c.index, count: n, unk: c.unk,
          cells: c.isRow ? line.slice(0, width) : line.slice(0, height),
          clues: c.isRow ? puzzle.rows[c.index] : puzzle.cols[c.index] };
      }
      if (best.count === 2) break;
    }
    return best;
  }

  function applyPlacement(g, br, p) {
    const g2 = g.slice();
    const filled = new Set(p);
    if (br.isRow) {
      for (let x = 0; x < width; x++) {
        const v = g2[br.index * width + x];
        if (v === UNKNOWN) g2[br.index * width + x] = filled.has(x) ? FILLED : EMPTY;
      }
    } else {
      for (let y = 0; y < height; y++) {
        const v = g2[y * width + br.index];
        if (v === UNKNOWN) g2[y * width + br.index] = filled.has(y) ? FILLED : EMPTY;
      }
    }
    return g2;
  }

  // DFS with lookahead: at a stuck node, try every placement of the most
  // constrained line, keep the survivors, fix what they all agree on, and
  // only branch when they disagree on everything left.
  function dfs(g) {
    let cur = g;
    while (true) {
      const st = propagate(puzzle, cur);
      if (st === 'solved') return cur;
      if (st === 'contradiction') return null;
      const br = pickBranch(cur);
      if (!br) return null;
      if (br.count < 2 || br.count > 64) {
        // Too many placements to look ahead: branch on one unknown cell.
        let cell = -1;
        if (br.isRow) {
          for (let x = 0; x < width; x++) if (cur[br.index * width + x] === UNKNOWN) { cell = br.index * width + x; break; }
        } else {
          for (let y = 0; y < height; y++) if (cur[y * width + br.index] === UNKNOWN) { cell = y * width + br.index; break; }
        }
        for (const v of [FILLED, EMPTY]) {
          const g2 = cur.slice();
          g2[cell] = v;
          const r = dfs(g2);
          if (r) return r;
        }
        return null;
      }
      const placements = [];
      enumPlacements(br.cells, br.clues, placements, 0, 0, []);
      const survivors = [];
      for (const p of placements) {
        const g2 = applyPlacement(cur, br, p);
        const st2 = propagate(puzzle, g2);
        if (st2 === 'solved') return g2;
        if (st2 === 'contradiction') continue;
        survivors.push(g2);
      }
      if (survivors.length === 0) return null;
      if (survivors.length === 1) { cur = survivors[0]; continue; }
      let fixed = false;
      for (let i = 0; i < cur.length; i++) {
        if (cur[i] !== UNKNOWN) continue;
        let allF = true, allE = true;
        for (const s of survivors) {
          if (s[i] !== FILLED) allF = false;
          if (s[i] !== EMPTY) allE = false;
          if (!allF && !allE) break;
        }
        if (allF) { cur[i] = FILLED; fixed = true; }
        else if (allE) { cur[i] = EMPTY; fixed = true; }
      }
      if (fixed) continue;
      for (const s of survivors) {
        const r = dfs(s);
        if (r) return r;
      }
      return null;
    }
  }

  const solved = dfs(grid);
  if (DEBUG) console.error(`solved=${!!solved} work=${workInstance} workTotal=${workTotal} size=${width}x${height}`);
  return { grid: solved ?? grid, solved: !!solved, nodes: workInstance };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(puzzle);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
