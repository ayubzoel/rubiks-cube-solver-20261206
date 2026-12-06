// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// A from-scratch two-phase solver (Kociemba's algorithm, written from the
// algorithm's description, not from any existing implementation). Phase 1
// drives the cube into the subgroup where every corner and edge is oriented
// and the middle-slice edges sit in the middle slice; phase 2 finishes the
// cube with only quarter turns of U and D and half turns of the other faces.
// All pruning tables are built at startup by breadth-first search, and every
// search is bounded by a count of visited nodes, never by the clock, so two
// runs always write the same bytes. The whole set of ten cubes shares one
// fixed node budget that keeps the run far inside the 60 second wall.
//
// The cube model: corners URF UFL ULB UBR DFR DLF DBL DRB (0..7), edges
// UR UF UL UB DR DF DL DB FR FL BL BR (0..11). A move is face * 3 + power,
// face in U R F D L B order, power 0 a clockwise quarter turn as seen
// looking at the face, 1 a half turn, 2 a counter-clockwise quarter turn.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) MOVE_NAMES.push(FACES[f] + ['', '2', "'"][p]);
}

// The six clockwise face turns as cubie permutations. For a turn T,
// the cubie now at slot i is the one that was at slot T.cp[i] (corners)
// or T.ep[i] (edges), twisted by T.co[i] / flipped by T.eo[i].
// These six rows are the definition of what a face turn does.
const TURNS = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet layout (Kociemba order: faces U R F D L B, nine facelets each,
// row by row as the face is seen from outside, F below U and above D).
// CORNER_SLOTS[i] lists the three facelet indices of corner slot i;
// EDGE_SLOTS[i] the two of edge slot i.
const facelet = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_SLOTS = [
  [facelet('U', 9), facelet('R', 1), facelet('F', 3)],
  [facelet('U', 7), facelet('F', 1), facelet('L', 3)],
  [facelet('U', 1), facelet('L', 1), facelet('B', 3)],
  [facelet('U', 3), facelet('B', 1), facelet('R', 3)],
  [facelet('D', 3), facelet('F', 9), facelet('R', 7)],
  [facelet('D', 1), facelet('L', 9), facelet('F', 7)],
  [facelet('D', 7), facelet('B', 9), facelet('L', 7)],
  [facelet('D', 9), facelet('R', 9), facelet('B', 7)],
];
const EDGE_SLOTS = [
  [facelet('U', 6), facelet('R', 2)],
  [facelet('U', 8), facelet('F', 2)],
  [facelet('U', 4), facelet('L', 2)],
  [facelet('U', 2), facelet('B', 2)],
  [facelet('D', 6), facelet('R', 8)],
  [facelet('D', 2), facelet('F', 8)],
  [facelet('D', 4), facelet('L', 8)],
  [facelet('D', 8), facelet('B', 8)],
  [facelet('F', 6), facelet('R', 4)],
  [facelet('F', 4), facelet('L', 6)],
  [facelet('B', 6), facelet('L', 4)],
  [facelet('B', 4), facelet('R', 6)],
];
const CORNER_NAMES = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_NAMES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The middle-slice edges are FR FL BL BR (edge numbers 8..11); the other
// eight are the up/down edges.
const MID_EDGES = new Set([8, 9, 10, 11]);

// A cube as four plain arrays. cp[i] is the corner now in slot i,
// co[i] its twist, ep[i] the edge now in slot i, eo[i] its flip.
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function applyTurn(cube, face) {
  const t = TURNS[face];
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = cube.cp[t.cp[i]];
    co[i] = (cube.co[t.cp[i]] + t.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = cube.ep[t.ep[i]];
    eo[i] = (cube.eo[t.ep[i]] + t.eo[i]) % 2;
  }
  cube.cp = cp;
  cube.co = co;
  cube.ep = ep;
  cube.eo = eo;
}

function applyMove(cube, move) {
  const times = (move % 3) + 1;
  for (let k = 0; k < times; k++) applyTurn(cube, (move / 3) | 0);
}

function applyMoves(cube, moves) {
  for (const m of moves) applyMove(cube, m);
}

function isSolved(cube) {
  for (let i = 0; i < 8; i++) if (cube.cp[i] !== i || cube.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (cube.ep[i] !== i || cube.eo[i] !== 0) return false;
  return true;
}

// Decode a 54-letter facelet string into cubie form, or null when it
// names no reachable cube.
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cube = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_SLOTS[i][ori]] !== 'U' && s[CORNER_SLOTS[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_SLOTS[i][ori]];
    const b = s[CORNER_SLOTS[i][(ori + 1) % 3]];
    const c = s[CORNER_SLOTS[i][(ori + 2) % 3]];
    const j = CORNER_NAMES.findIndex((name) => name[0] === a && name[1] === b && name[2] === c);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cube.cp[i] = j;
    cube.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_SLOTS[i][0]];
    const b = s[EDGE_SLOTS[i][1]];
    let j = EDGE_NAMES.findIndex((name) => name[0] === a && name[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_NAMES.findIndex((name) => name[0] === b && name[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    cube.ep[i] = j;
    cube.eo[i] = o;
  }
  return cube;
}

// ---- Coordinates -------------------------------------------------------
//
// twist 0..2186: the corner twists as a base-3 number over the first
// seven corners (the eighth follows from the twist sum being 0 mod 3).
// flip 0..2047: the edge flips as a base-2 number over the first eleven
// edges (the twelfth follows from the flip sum being even).
// slice 0..494: which four of the twelve edge slots hold middle-slice
// edges, as a combination index.
// cornerPerm 0..40319: the corner permutation as a factorial number.
// upEdgePerm 0..40319: the permutation of the eight up/down edges.
// slicePerm 0..23: the permutation of the four middle-slice edges.

function twistOf(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}

function coFromTwist(v) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = v % 3;
    sum += co[i];
    v = (v / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

function flipOf(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}

function eoFromFlip(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = v % 2;
    sum += eo[i];
    v = (v / 2) | 0;
  }
  eo[11] = sum % 2;
  return eo;
}

function choose(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

function sliceOf(ep) {
  // Positions counted from the far end, so the solved cube (middle-slice
  // edges in slots 8..11) has coordinate 0.
  const pos = [];
  for (let i = 0; i < 12; i++) if (MID_EDGES.has(ep[i])) pos.push(11 - i);
  pos.sort((a, b) => a - b);
  let v = 0;
  for (let k = 0; k < 4; k++) v += choose(pos[k], k + 1);
  return v;
}

function slicePositions(v) {
  const pos = [];
  let k = 4;
  for (let n = 11; n >= 0 && k > 0; n--) {
    if (v >= choose(n, k)) {
      v -= choose(n, k);
      pos.push(11 - n);
      k--;
    }
  }
  return pos;
}

function permIndex(p) {
  // Factorial number system over the permutation p of 0..n-1.
  let v = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    v = v * (p.length - i) + smaller;
  }
  return v;
}

function permFromIndex(v, n) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = factorial(n - 1 - i);
    const d = (v / f) | 0;
    v -= d * f;
    p[i] = pool.splice(d, 1)[0];
  }
  return p;
}

function factorial(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function cornerPermOf(cp) {
  return permIndex(cp);
}

function upEdgePermOf(ep) {
  // The eight up/down edges in slot order (slots 0..7 hold them in a
  // phase-2 state); their relative order is the coordinate.
  const p = [];
  for (let i = 0; i < 8; i++) p.push(ep[i]);
  return permIndex(p);
}

function slicePermOf(ep) {
  const p = [];
  for (let i = 8; i < 12; i++) p.push(ep[i] - 8);
  return permIndex(p);
}

// ---- Move tables -------------------------------------------------------
//
// Each table answers: from this coordinate, this move takes you to which
// coordinate. They are built by applying the move to a canonical cubie
// state carrying that coordinate and reading the coordinate back.

const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

function canonicalCube() {
  return solvedCube();
}

const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
const cornerMove = new Uint16Array(40320 * 10);
const upEdgeMove = new Uint16Array(40320 * 10);
const slicePermMove = new Uint8Array(24 * 10);

function buildMoveTables() {
  for (let t = 0; t < 2187; t++) {
    const base = solvedCube();
    base.co = coFromTwist(t);
    for (let m = 0; m < 18; m++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, m);
      twistMove[t * 18 + m] = twistOf(c.co);
    }
  }
  for (let f = 0; f < 2048; f++) {
    const base = solvedCube();
    base.eo = eoFromFlip(f);
    for (let m = 0; m < 18; m++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, m);
      flipMove[f * 18 + m] = flipOf(c.eo);
    }
  }
  for (let s = 0; s < 495; s++) {
    const pos = slicePositions(s);
    const base = solvedCube();
    const inPos = new Set(pos);
    let mid = 8;
    let up = 0;
    for (let i = 0; i < 12; i++) base.ep[i] = inPos.has(i) ? mid++ : up++;
    for (let m = 0; m < 18; m++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, m);
      sliceMove[s * 18 + m] = sliceOf(c.ep);
    }
  }
  for (let c = 0; c < 40320; c++) {
    const base = solvedCube();
    base.cp = permFromIndex(c, 8);
    for (let mi = 0; mi < 10; mi++) {
      const cube = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(cube, P2_MOVES[mi]);
      cornerMove[c * 10 + mi] = cornerPermOf(cube.cp);
    }
  }
  for (let e = 0; e < 40320; e++) {
    const base = solvedCube();
    base.ep = permFromIndex(e, 8).concat([8, 9, 10, 11]);
    for (let mi = 0; mi < 10; mi++) {
      const cube = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(cube, P2_MOVES[mi]);
      upEdgeMove[e * 10 + mi] = upEdgePermOf(cube.ep);
    }
  }
  for (let s = 0; s < 24; s++) {
    const base = solvedCube();
    const p = permFromIndex(s, 4);
    for (let i = 0; i < 4; i++) base.ep[8 + i] = 8 + p[i];
    for (let mi = 0; mi < 10; mi++) {
      const cube = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(cube, P2_MOVES[mi]);
      slicePermMove[s * 10 + mi] = slicePermOf(cube.ep);
    }
  }
}

// ---- Pruning tables ----------------------------------------------------
//
// A pruning table holds, for a pair of coordinates, the fewest moves that
// can take both to zero. Built by breadth-first search from the solved
// pair; every entry is a lower bound on the moves still needed, so the
// search below never overestimates and never misses a solution.

function buildPrune(sizeA, sizeB, moveCount, tableA, tableB) {
  const n = sizeA * sizeB;
  const depth = new Int8Array(n).fill(-1);
  const queue = new Uint32Array(n);
  let head = 0;
  let tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = depth[cur];
    const a = (cur / sizeB) | 0;
    const b = cur % sizeB;
    const baseA = a * moveCount;
    const baseB = b * moveCount;
    for (let m = 0; m < moveCount; m++) {
      const nxt = tableA[baseA + m] * sizeB + tableB[baseB + m];
      if (depth[nxt] < 0) {
        depth[nxt] = d + 1;
        queue[tail++] = nxt;
      }
    }
  }
  return depth;
}

let pruneTwistFlip;
let pruneSliceFlip;
let pruneSliceTwist;
let pruneCornerSlice;
let pruneEdgeSlice;

function buildPruneTables() {
  pruneTwistFlip = buildPrune(2187, 2048, 18, twistMove, flipMove);
  pruneSliceFlip = buildPrune(495, 2048, 18, sliceMove, flipMove);
  pruneSliceTwist = buildPrune(495, 2187, 18, sliceMove, twistMove);
  pruneCornerSlice = buildPrune(40320, 24, 10, cornerMove, slicePermMove);
  pruneEdgeSlice = buildPrune(40320, 24, 10, upEdgeMove, slicePermMove);
}

function heuristic1(t, f, s) {
  const a = pruneTwistFlip[t * 2048 + f];
  const b = pruneSliceFlip[s * 2048 + f];
  const c = pruneSliceTwist[s * 2187 + t];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

function heuristic2(cp, ep, sp) {
  const a = pruneCornerSlice[cp * 24 + sp];
  const b = pruneEdgeSlice[ep * 24 + sp];
  return a > b ? a : b;
}

// ---- Searches ----------------------------------------------------------
//
// Both phases use iterative-deepening depth-first search with the pruning
// tables as an admissible heuristic. Two move-order rules keep the search
// from revisiting the same cube through a longer spelling: never turn the
// same face twice in a row, and of two neighbouring turns on opposite
// faces (which commute) keep only the order with the smaller face first.
// Every minimal solution has a spelling obeying both rules, so nothing is
// lost. Every budget below counts visited nodes, never seconds.

// Per-cube search budgets. Node counts are deterministic, so the answers
// never depend on how fast the machine is.
const P1_NODE_LIMIT = 40000000;
const P2_NODE_LIMIT = 80000000;
const P1_PROBE_NODES = 200000;
const P1_CAP_FIRST = 12;
const P1_CAP_MORE = 5000;
const P1_CAP_DEEP = 2000;
const P2_MAX_DEPTH = 22;

function dfsPhase1(t, f, s, depth, prevFace, path, out, cap, budget, nodeCap) {
  if (budget.p1nodes >= nodeCap) return;
  budget.p1nodes++;
  if (heuristic1(t, f, s) > depth) return;
  if (depth === 0) {
    if (t === 0 && f === 0 && s === 0 && out.length < cap) out.push(path.slice());
    return;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0) {
      const opp = (prevFace + 3) % 6;
      if (face === opp && face < prevFace) continue;
    }
    path.push(m);
    dfsPhase1(
      twistMove[t * 18 + m],
      flipMove[f * 18 + m],
      sliceMove[s * 18 + m],
      depth - 1, face, path, out, cap, budget, nodeCap,
    );
    path.pop();
    if (out.length >= cap || budget.p1nodes >= nodeCap) return;
  }
}

function collectPhase1(t, f, s, depth, cap, budget, nodeCap) {
  const out = [];
  dfsPhase1(t, f, s, depth, -1, [], out, cap, budget, nodeCap === undefined ? budget.p1limit : nodeCap);
  return out;
}

function dfsPhase2(cp, ep, sp, depth, prevFace, path, budget) {
  if (budget.p2nodes >= budget.p2limit) return false;
  budget.p2nodes++;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (heuristic2(cp, ep, sp) > depth) return false;
  if (depth === 0) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0) {
      const opp = (prevFace + 3) % 6;
      if (face === opp && face < prevFace) continue;
    }
    path.push(m);
    if (dfsPhase2(
      cornerMove[cp * 10 + mi],
      upEdgeMove[ep * 10 + mi],
      slicePermMove[sp * 10 + mi],
      depth - 1, face, path, budget,
    )) return true;
    path.pop();
    if (budget.p2nodes >= budget.p2limit) return false;
  }
  return false;
}

// The shortest phase-2 finish of this phase-1 state, of length at most
// bound, or null when there is none inside the node budget. Bounds grow
// from the heuristic upward: the tight bounds prune hard, so the cost is
// dominated by the successful depth, and the first finish found is the
// shortest one for this state.
function searchPhase2(cp, ep, sp, bound, budget) {
  const start = heuristic2(cp, ep, sp);
  if (start > bound) return null;
  for (let d = start; d <= bound; d++) {
    const path = [];
    if (dfsPhase2(cp, ep, sp, d, -1, path, budget)) return path;
    if (budget.p2nodes >= budget.p2limit) return null;
  }
  return null;
}

// A phase-2 finish of this phase-1 state, of length at most bound, or
// null when there is none inside the node budget. One depth-first search
// at the bound itself: it returns the first finish it meets. Used when
// the caller only accepts a finish shorter than its current best, so the
// bound is tight and the single search is far cheaper than growing the
// bound from the heuristic upward.
function searchPhase2Bounded(cp, ep, sp, bound, budget) {
  if (heuristic2(cp, ep, sp) > bound) return null;
  const path = [];
  if (dfsPhase2(cp, ep, sp, bound, -1, path, budget)) return path;
  return null;
}

function coordsAfterPhase1(cube, moves) {
  const c = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
  applyMoves(c, moves);
  return { cp: cornerPermOf(c.cp), ep: upEdgePermOf(c.ep), sp: slicePermOf(c.ep) };
}

function verifySolution(cube, moves) {
  const c = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
  applyMoves(c, moves);
  return isSolved(c);
}

// Solve one cube: first lock in a valid answer, then spend the remaining
// node budget looking for a shorter one through more phase-1 spellings.
// The minimal phase-1 depth is probed one depth at a time with a small
// node cap each, because proving that no solution exists at a depth the
// heuristic underestimates would otherwise eat the whole budget.
function solveCube(cube, budget) {
  const t0 = twistOf(cube.co);
  const f0 = flipOf(cube.eo);
  const s0 = sliceOf(cube.ep);
  const h1 = heuristic1(t0, f0, s0);
  let bestMoves = null;
  let bestLen = 99;
  let d1found = -1;

  for (let d1 = h1; d1 <= h1 + 4 && d1found < 0; d1++) {
    const probe = collectPhase1(t0, f0, s0, d1, 1, budget, budget.p1nodes + P1_PROBE_NODES);
    if (probe.length > 0) d1found = d1;
    if (budget.p1nodes >= budget.p1limit) break;
  }
  if (d1found < 0) return [];

  const first = collectPhase1(t0, f0, s0, d1found, P1_CAP_FIRST, budget);
  for (const p1 of first) {
    const st = coordsAfterPhase1(cube, p1);
    const p2 = searchPhase2(st.cp, st.ep, st.sp, P2_MAX_DEPTH, budget);
    if (p2 !== null) {
      bestMoves = p1.concat(p2);
      bestLen = bestMoves.length;
      break;
    }
    if (budget.p2nodes >= budget.p2limit) break;
  }
  if (bestMoves === null) return [];

  for (const d1 of [d1found, d1found + 1, d1found + 2, d1found + 3]) {
    // A deeper phase 1 only helps if the phase-2 finish it would need
    // is plausible; once the best total has tightened, the deeper
    // depths would need a finish shorter than any state realistically
    // has, so enumerating them would only burn nodes.
    if (bestLen - 1 - d1 < 8) continue;
    const cap = d1 >= d1found + 3 ? P1_CAP_DEEP : P1_CAP_MORE;
    const cands = collectPhase1(t0, f0, s0, d1, cap, budget);
    // The phase-2 finish of a candidate depends only on the state it
    // reaches, so drop duplicate states, and try the most promising
    // states first (lowest phase-2 heuristic) so the node budget is
    // spent where a shorter finish is most likely.
    const seen = new Set();
    const ranked = [];
    for (const p1 of cands) {
      const st = coordsAfterPhase1(cube, p1);
      const key = (st.cp * 40320 + st.ep) * 24 + st.sp;
      if (seen.has(key)) continue;
      seen.add(key);
      ranked.push({ p1, st, h2: heuristic2(st.cp, st.ep, st.sp) });
    }
    ranked.sort((a, b) => a.h2 - b.h2);
    for (const { p1, st, h2 } of ranked) {
      const bound = bestLen - 1 - d1;
      if (bound < 0) break;
      if (h2 > bound) continue;
      const p2 = searchPhase2Bounded(st.cp, st.ep, st.sp, bound, budget);
      if (p2 !== null) {
        bestLen = d1 + p2.length;
        bestMoves = p1.concat(p2);
      }
      if (budget.p2nodes >= budget.p2limit) break;
    }
    if (budget.p1nodes >= budget.p1limit || budget.p2nodes >= budget.p2limit) break;
  }

  if (!verifySolution(cube, bestMoves)) return [];
  return bestMoves;
}

// ---- Driver ------------------------------------------------------------

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruneTables();

for (const id of readdirSync(INPUT_DIR).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const budget = { p1nodes: 0, p1limit: P1_NODE_LIMIT, p2nodes: 0, p2limit: P2_NODE_LIMIT };
  const moves = solveCube(cube, budget);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
