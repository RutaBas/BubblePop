/*
 * Adversarial verification gate for the Bubble-Pop logic core.
 * Run: node test/verify.js   (exit 0 only if EVERY check passes)
 *
 * Philosophy: the solver is assumed WRONG until independent numbers say so.
 * Neighbours are recomputed from raw HEX GEOMETRY (centre distance == 1 bubble
 * diameter), clusters from our OWN flood-fill, floating drops from our OWN
 * ceiling BFS, and every certified winning sequence is REPLAYED here through
 * applyShot (not the solver's own replay) and judged cleared. The solver's own
 * validators are never trusted as evidence.
 *
 * Rules recomputed (from SPEC): ceiling-anchored offset hex grid; a landed
 * bubble whose same-colour cluster reaches size >=3 pops the whole cluster; any
 * group then disconnected from the ceiling drops. Tiers graded by minimum
 * technique REQUIRED: easy=greedy, medium=greedy-fails-but-<=1-setup-bank-free
 * wins, hard=that bounded search PROVABLY fails yet full search wins.
 */
"use strict";

var path = require("path");
var L = require(path.join(__dirname, "..", "src", "logic.js"));
var S = require(path.join(__dirname, "..", "src", "solver.js"));
var G = require(path.join(__dirname, "..", "src", "generator.js"));
var RNG = require(path.join(__dirname, "..", "src", "rng.js"));

// ------------------------------------------------------------ harness core --

var results = [];
function check(name, fn) {
  var t0 = Date.now();
  var r;
  try {
    r = fn();
  } catch (e) {
    r = { pass: false, detail: "EXCEPTION: " + (e && e.stack || e) };
  }
  r.ms = Date.now() - t0;
  r.name = name;
  results.push(r);
  console.log((r.pass ? "PASS" : "FAIL") + "  " + name + "  [" + r.ms + " ms]");
  console.log("      " + r.detail.split("\n").join("\n      "));
  return r;
}

// ---------------------------------- independent geometry (from SPEC only) --

var VS = Math.sqrt(3) / 2;
function rowW(W, r) { return (r % 2 === 0) ? W : W - 1; }
function inB(W, H, r, c) { return r >= 0 && r < H && c >= 0 && c < rowW(W, r); }
function ctr(r, c) { return { x: (r % 2 === 0) ? c : c + 0.5, y: r * VS }; }

// Independent hex neighbours: any in-bounds cell whose CENTRE is one bubble
// diameter away (dist^2 ~= 1). Derived purely from the geometric centres in the
// SPEC, so it does NOT reuse logic.neighbors' delta tables.
function geoNeighbors(W, H, r, c) {
  var a = ctr(r, c), out = [];
  for (var rr = r - 1; rr <= r + 1; rr++) {
    if (rr < 0 || rr >= H) continue;
    for (var cc = 0; cc < rowW(W, rr); cc++) {
      if (rr === r && cc === c) continue;
      var b = ctr(rr, cc);
      var d2 = (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
      if (d2 < 1.05) out.push(rr + "," + cc);
    }
  }
  return out;
}

// Our own same-colour flood-fill using GEOMETRIC neighbours (independent of
// logic.neighbors and logic.cluster).
function geoCluster(board, r, c) {
  var color = board.rows[r][c];
  if (color === null) return [];
  var seen = {}, stack = [[r, c]], out = [];
  seen[r + "," + c] = 1;
  while (stack.length) {
    var cur = stack.pop();
    out.push(cur[0] + "," + cur[1]);
    var nb = geoNeighbors(board.W, board.H, cur[0], cur[1]);
    for (var i = 0; i < nb.length; i++) {
      var p = nb[i].split(","), nr = +p[0], nc = +p[1];
      if (!seen[nb[i]] && board.rows[nr][nc] === color) {
        seen[nb[i]] = 1; stack.push([nr, nc]);
      }
    }
  }
  return out;
}

// Our own ceiling-anchor BFS (independent). Returns set of anchored keys.
function geoAnchored(board) {
  var anchored = {}, stack = [];
  for (var c = 0; c < board.rows[0].length; c++) {
    if (board.rows[0][c] !== null) { anchored["0," + c] = 1; stack.push([0, c]); }
  }
  while (stack.length) {
    var cur = stack.pop();
    var nb = geoNeighbors(board.W, board.H, cur[0], cur[1]);
    for (var i = 0; i < nb.length; i++) {
      var p = nb[i].split(","), nr = +p[0], nc = +p[1];
      if (!anchored[nb[i]] && board.rows[nr][nc] !== null) {
        anchored[nb[i]] = 1; stack.push([nr, nc]);
      }
    }
  }
  return anchored;
}

// Build a random colored board (ceiling-down so it is anchored). Not necessarily
// a "legal opening" — used only to stress cluster / neighbour code.
function randBoard(W, H, colors, rng, fill) {
  var b = L.makeEmptyBoard(W, H);
  for (var r = 0; r < H; r++) {
    for (var c = 0; c < b.rows[r].length; c++) {
      if (rng() < fill) b.rows[r][c] = 1 + RNG.randInt(rng, colors);
    }
  }
  return b;
}

// INDEPENDENT replay: draw colours in queue order, require each shot's cell to
// be a currently-legal landing cell (via logic.legalLandingCells only), apply
// via logic.applyShot, return whether the board ends cleared. Deliberately does
// NOT call solver.replaySequence.
function independentReplay(board, queue, sequence) {
  var b = L.cloneBoard(board);
  for (var i = 0; i < sequence.length; i++) {
    var shot = sequence[i], color = queue[i];
    if (shot.color !== undefined && shot.color !== color) {
      return { cleared: false, reason: "color mismatch at " + i };
    }
    var legal = L.legalLandingCells(b), match = null;
    for (var j = 0; j < legal.length; j++) {
      if (legal[j].r === shot.r && legal[j].c === shot.c) { match = legal[j]; break; }
    }
    if (!match) return { cleared: false, reason: "illegal cell at " + i };
    if (shot.viaBank !== undefined && !!shot.viaBank !== !!match.viaBank) {
      return { cleared: false, reason: "bank flag mismatch at " + i };
    }
    var res = L.applyShot(b, { r: shot.r, c: shot.c }, color);
    b = res.board;
    if (L.isCleared(b)) return { cleared: true, usedShots: i + 1 };
  }
  return { cleared: L.isCleared(b) };
}

function serial(b) { return L.serialize(b); }

// ------------------------------------------------------------- shared pool --
// One gated level pool per tier (reused by soundness / grading / fidelity).

var GENCOUNT = { easy: 25, medium: 25, hard: 15 };
var POOL = { easy: [], medium: [], hard: [] };
(function prime() {
  var tiers = ["easy", "medium", "hard"];
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t];
    for (var i = 0; i < GENCOUNT[tier]; i++) POOL[tier].push(G.generate(tier, 1000 + i));
  }
})();

// ================================================================ CHECK 1 ==
// NEIGHBOUR SYMMETRY & GEOMETRY: b in nbrs(a) <=> a in nbrs(b); the delta-table
// neighbours exactly equal the geometric (centre-distance) neighbours; every
// returned index is in bounds; interior cells have the full hex degree of 6.

check("1. NEIGHBOURS: symmetry + geometry match + in-bounds + degree", function () {
  var sizes = [[7, 6], [8, 8], [9, 10], [4, 4], [3, 5], [5, 3], [2, 2], [6, 7]];
  var cells = 0, mism = 0, offboard = 0, asym = 0, interior = 0, badInterior = 0;
  var samples = [];
  for (var si = 0; si < sizes.length; si++) {
    var W = sizes[si][0], H = sizes[si][1];
    var b = L.makeEmptyBoard(W, H);
    for (var r = 0; r < H; r++) {
      for (var c = 0; c < b.rows[r].length; c++) {
        cells++;
        var got = L.neighbors(b, r, c).map(function (x) { return x[0] + "," + x[1]; });
        // in-bounds
        for (var g = 0; g < got.length; g++) {
          var p = got[g].split(","), nr = +p[0], nc = +p[1];
          if (!inB(W, H, nr, nc)) offboard++;
        }
        // geometry match (as sets)
        var exp = geoNeighbors(W, H, r, c);
        var gs = got.slice().sort().join("|"), es = exp.slice().sort().join("|");
        if (gs !== es) { mism++; if (samples.length < 6) samples.push(W + "x" + H + " (" + r + "," + c + ") got[" + gs + "] exp[" + es + "]"); }
        // symmetry
        for (g = 0; g < got.length; g++) {
          var pp = got[g].split(","), ar = +pp[0], ac = +pp[1];
          var back = L.neighbors(b, ar, ac).map(function (x) { return x[0] + "," + x[1]; });
          if (back.indexOf(r + "," + c) < 0) asym++;
        }
        // interior degree: a cell whose full 6-neighbour geometric ring is all
        // in bounds must report exactly 6 neighbours.
        if (exp.length === 6) { interior++; if (got.length !== 6) badInterior++; }
      }
    }
  }
  var pass = cells > 0 && mism === 0 && offboard === 0 && asym === 0 && badInterior === 0 && interior > 0;
  return {
    pass: pass,
    detail: [
      "cells checked=" + cells + " across " + sizes.length + " board sizes",
      "geometry mismatches=" + mism + ", off-board indices=" + offboard + ", asymmetric pairs=" + asym,
      "interior (degree-6) cells=" + interior + ", wrong-degree interior=" + badInterior,
      samples.length ? "samples:\n" + samples.join("\n") : ""
    ].filter(Boolean).join("\n")
  };
});

// ================================================================ CHECK 2 ==
// CLUSTER / FLOOD-FILL: logic.cluster == our independent geometric BFS on both
// hand-made boards with KNOWN clusters and thousands of random boards.

check("2. CLUSTER: logic.cluster == independent geometric BFS (hand + random)", function () {
  var failures = [], handChecked = 0;

  // hand board (W=4,H=4): a known color-1 L-shape and an isolated color-1.
  var hb = L.makeEmptyBoard(4, 4);
  hb.rows[0][0] = 1; hb.rows[0][1] = 1; hb.rows[1][0] = 1;   // connected triple
  hb.rows[2][3] = 1;                                          // isolated same color
  hb.rows[0][2] = 2;                                          // neighbour, other color
  var cl = L.cluster(hb, 0, 0).map(function (x) { return x.r + "," + x.c; }).sort().join("|");
  var want = ["0,0", "0,1", "1,0"].sort().join("|");
  handChecked++;
  if (cl !== want) failures.push("hand L-shape cluster got[" + cl + "] want[" + want + "]");
  var iso = L.cluster(hb, 2, 3).map(function (x) { return x.r + "," + x.c; }).join("|");
  handChecked++;
  if (iso !== "2,3") failures.push("isolated cluster got[" + iso + "] want[2,3]");
  // the color-2 neighbour must NOT be swept into the color-1 cluster
  if (cl.indexOf("0,2") >= 0) failures.push("cross-color leak: (0,2) in color-1 cluster");

  // random boards: every occupied cell's cluster must match geoCluster exactly.
  var rng = RNG.makeRng("bubble-cluster-verify");
  var boards = 0, cellsChecked = 0, mismatchCount = 0;
  for (var it = 0; it < 400; it++) {
    var W = 3 + RNG.randInt(rng, 7), H = 3 + RNG.randInt(rng, 8);
    var colors = 2 + RNG.randInt(rng, 4);
    var b = randBoard(W, H, colors, rng, 0.55);
    boards++;
    for (var r = 0; r < H; r++) {
      for (var c = 0; c < b.rows[r].length; c++) {
        if (b.rows[r][c] === null) continue;
        cellsChecked++;
        var got = L.cluster(b, r, c).map(function (x) { return x.r + "," + x.c; }).sort().join("|");
        var exp = geoCluster(b, r, c).slice().sort().join("|");
        if (got !== exp) {
          mismatchCount++;
          if (failures.length < 8) failures.push("mismatch " + W + "x" + H + " @(" + r + "," + c + ")");
        }
      }
    }
  }
  var pass = failures.length === 0 && mismatchCount === 0;
  return {
    pass: pass,
    detail: [
      "hand cases=" + handChecked + " (L-shape triple + isolated + cross-color guard)",
      "random boards=" + boards + ", occupied cells cluster-checked=" + cellsChecked,
      "cluster mismatches vs independent BFS=" + mismatchCount,
      failures.length ? failures.join("\n") : "all clusters agree"
    ].join("\n")
  };
});

// ================================================================ CHECK 3 ==
// applyShot: PURE (no mutation), pops exactly a >=3 cluster, keeps <3 (setup),
// and FLOATING DROP removes exactly the group disconnected from the ceiling.

check("3. applyShot: purity + pop(>=3) + setup(<3) + floating-drop counts", function () {
  var failures = [];

  // (a) PURITY: original board untouched over many random shots.
  var rng = RNG.makeRng("bubble-purity-verify");
  var pureRuns = 0, mutated = 0;
  for (var it = 0; it < 300; it++) {
    var W = 4 + RNG.randInt(rng, 5), H = 4 + RNG.randInt(rng, 6);
    var b = randBoard(W, H, 3, rng, 0.4);
    var before = serial(b);
    var legal = L.legalLandingCells(b);
    if (!legal.length) continue;
    var cell = legal[RNG.randInt(rng, legal.length)];
    L.applyShot(b, { r: cell.r, c: cell.c }, 1 + RNG.randInt(rng, 3));
    pureRuns++;
    if (serial(b) !== before) mutated++;
  }
  if (mutated > 0) failures.push("applyShot mutated input board on " + mutated + "/" + pureRuns + " runs");

  // (b) POP exactly a 3-cluster. Color 1 at (0,0),(0,1); shot 1 at (1,0)
  //     (odd-row up-neighbours are (0,0),(0,1)) -> cluster {(0,0),(0,1),(1,0)}.
  var pb = L.makeEmptyBoard(4, 4);
  pb.rows[0][0] = 1; pb.rows[0][1] = 1;
  var pr = L.applyShot(pb, { r: 1, c: 0 }, 1);
  if (pr.popped !== 3) failures.push("(b) popped=" + pr.popped + " expected 3");
  if (pr.dropped !== 0) failures.push("(b) dropped=" + pr.dropped + " expected 0");
  var pk = pr.poppedCells.map(function (x) { return x.r + "," + x.c; }).sort().join("|");
  if (pk !== ["0,0", "0,1", "1,0"].sort().join("|")) failures.push("(b) popped cells [" + pk + "]");
  if (pr.board.rows[0][0] !== null || pr.board.rows[0][1] !== null || pr.board.rows[1][0] !== null)
    failures.push("(b) popped cells not cleared on returned board");

  // (c) SETUP: shot forms a cluster of only 2 -> nothing pops, bubble stays.
  var sb = L.makeEmptyBoard(4, 4);
  sb.rows[0][0] = 1;                       // lone color-1
  var sr = L.applyShot(sb, { r: 1, c: 0 }, 1);   // cluster {(0,0),(1,0)} size 2
  if (sr.popped !== 0) failures.push("(c) setup popped=" + sr.popped + " expected 0");
  if (sr.board.rows[1][0] !== 1) failures.push("(c) setup bubble did not stay placed");

  // (d) FLOATING DROP. A=(0,0),(1,0); B group=(2,0),(3,0) anchored ONLY through
  //     A's (1,0). Shot A at (0,1) -> pops {(0,0),(0,1),(1,0)}; that removes
  //     B's sole anchor so {(2,0),(3,0)} drops. Expect popped=3, dropped=2.
  var db = L.makeEmptyBoard(4, 4);
  db.rows[0][0] = 1; db.rows[1][0] = 1;    // A column (anchored)
  db.rows[2][0] = 2; db.rows[3][0] = 2;    // B group hanging under A
  // sanity: B is anchored ONLY via A per our independent BFS.
  var anchoredBefore = geoAnchored(db);
  if (!anchoredBefore["2,0"] || !anchoredBefore["3,0"]) failures.push("(d) fixture: B not anchored pre-shot (bad fixture)");
  var dr = L.applyShot(db, { r: 0, c: 1 }, 1);
  if (dr.popped !== 3) failures.push("(d) popped=" + dr.popped + " expected 3");
  if (dr.dropped !== 2) failures.push("(d) dropped=" + dr.dropped + " expected 2");
  var dk = dr.droppedCells.map(function (x) { return x.r + "," + x.c; }).sort().join("|");
  if (dk !== ["2,0", "3,0"].sort().join("|")) failures.push("(d) dropped cells [" + dk + "] expected [2,0|3,0]");
  if (!L.isCleared(dr.board)) failures.push("(d) board not fully cleared after pop+drop");
  // independent confirmation: after removing the popped cells, our own BFS
  // agrees exactly those two cells are the floaters.
  var afterPop = L.cloneBoard(db);
  afterPop.rows[0][0] = null; afterPop.rows[0][1] = null; afterPop.rows[1][0] = null;
  var anch = geoAnchored(afterPop);
  var floaters = [];
  if (afterPop.rows[2][0] !== null && !anch["2,0"]) floaters.push("2,0");
  if (afterPop.rows[3][0] !== null && !anch["3,0"]) floaters.push("3,0");
  if (floaters.sort().join("|") !== ["2,0", "3,0"].sort().join("|"))
    failures.push("(d) independent floater set [" + floaters.join("|") + "]");

  return {
    pass: failures.length === 0,
    detail: [
      "(a) purity runs=" + pureRuns + " mutated=" + mutated,
      "(b) pop3: popped=" + pr.popped + " cells=" + pk,
      "(c) setup: popped=" + sr.popped + " bubble stays=" + (sr.board.rows[1][0] === 1),
      "(d) drop: popped=" + dr.popped + " dropped=" + dr.dropped + " cleared=" + L.isCleared(dr.board),
      failures.length ? failures.join("\n") : "applyShot pure & correct on all cases"
    ].join("\n")
  };
});

// ================================================================ CHECK 4 ==
// SOLVER SOUNDNESS (no false wins): fresh-solve every gated level with the
// solver's OWN self-check DISABLED, then REPLAY the returned sequence here via
// applyShot. Any non-null solve that does not replay to a cleared board = FAIL.

check("4. SOLVER SOUNDNESS: certified sequence replays to a cleared board", function () {
  var tiers = ["easy", "medium", "hard"];
  var solved = 0, nullWins = 0, replayFail = 0, shotsTotal = 0, examples = [];
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t];
    for (var i = 0; i < POOL[tier].length; i++) {
      var lvl = POOL[tier][i];
      // fresh, independent solve; disable the solver's internal replay so it
      // cannot self-censor an unsound line — WE are the judge.
      var res = S.solve(lvl.board, lvl.queue,
        { nodeCap: G.configForTier(tier).nodeCap, checkAgainstTruth: false });
      if (!res.win) { nullWins++; examples.push(tier + "#" + i + ": solve returned no win"); continue; }
      solved++;
      var rep = independentReplay(lvl.board, lvl.queue, res.sequence);
      if (!rep.cleared) {
        replayFail++;
        if (examples.length < 6) examples.push(tier + "#" + i + ": replay NOT cleared (" + (rep.reason || "residual bubbles") + ")");
      } else {
        shotsTotal += rep.usedShots;
      }
    }
  }
  var pass = solved > 0 && nullWins === 0 && replayFail === 0;
  return {
    pass: pass,
    detail: [
      "levels solved fresh=" + solved + " (null-wins=" + nullWins + ")",
      "independent replay failures=" + replayFail + " (ANY>0 means a hallucinated win)",
      "total certified shots replayed=" + shotsTotal,
      examples.length ? examples.join("\n") : "every certified sequence independently clears its board"
    ].join("\n")
  };
});

// ================================================================ CHECK 5 ==
// SOLVER COMPLETENESS SANITY: tiny hand-made solvable boards -> non-null;
// hand-made unsolvable boards (color never in queue / budget too small) -> null.

check("5. COMPLETENESS SANITY: solvable=>win, unsolvable=>null (no hallucination)", function () {
  var failures = [];

  // (a) solvable: color 1 at (0,0),(0,1); one shot of color 1 clears it.
  var s1 = L.makeEmptyBoard(3, 3);
  s1.rows[0][0] = 1; s1.rows[0][1] = 1;
  var r1 = S.solve(s1, [1], { checkAgainstTruth: false });
  if (!r1.win) failures.push("(a) trivial solvable board reported unsolvable");
  else {
    var rep1 = independentReplay(s1, [1], r1.sequence);
    if (!rep1.cleared) failures.push("(a) 'win' does not actually clear");
  }

  // (b) solvable requiring 2 shots (two separate pairs), queue has both.
  var s2 = L.makeEmptyBoard(5, 4);
  s2.rows[0][0] = 1; s2.rows[0][1] = 1;   // pair A
  s2.rows[0][3] = 2; s2.rows[0][4] = 2;   // pair B
  var r2 = S.solve(s2, [1, 2], { checkAgainstTruth: false });
  if (!r2.win) failures.push("(b) two-pair board reported unsolvable");
  else if (!independentReplay(s2, [1, 2], r2.sequence).cleared) failures.push("(b) 'win' does not clear");

  // (c) UNSOLVABLE: lone bubble of a color that never appears in the queue and
  //     is ceiling-anchored (cannot drop). No sequence can remove it.
  var u1 = L.makeEmptyBoard(4, 4);
  u1.rows[0][0] = 2;
  var ru1 = S.solve(u1, [1, 1, 1, 1], { checkAgainstTruth: false });
  if (ru1.win) failures.push("(c) hallucinated win on unpoppable lone bubble");
  if (ru1.overflow) failures.push("(c) search overflowed (cannot certify unsolvable)");

  // (d) UNSOLVABLE by BUDGET: the two-pair board of (b) but only ONE shot.
  var ru2 = S.solve(s2, [1], { checkAgainstTruth: false });
  if (ru2.win) failures.push("(d) hallucinated win with insufficient budget");

  // (e) UNSOLVABLE: empty queue, non-empty board.
  var ru3 = S.solve(s1, [], { checkAgainstTruth: false });
  if (ru3.win) failures.push("(e) hallucinated win with empty queue");

  // (f) UNSOLVABLE with a FIREBALL — the reworked solve() iteratively deepens on
  //     setup budget; a lone color-2 FIREBALL, ceiling-anchored, can never join a
  //     color-1 (>=3) cluster (so it never ignites) and never drops. No setup
  //     ladder may hallucinate a win. checkAgainstTruth ON so an unsound win would
  //     ALSO throw inside solve.
  var uf = L.makeEmptyBoard(4, 4);
  uf.rows[0][0] = 2; L.setFire(uf, 0, 0, true);
  var ruf = { win: false, overflow: false };
  try { ruf = S.solve(uf, [1, 1, 1, 1], { checkAgainstTruth: true }); }
  catch (e) { failures.push("(f) solve threw on unsolvable fireball board: " + e); }
  if (ruf.win) failures.push("(f) hallucinated win on unpoppable lone FIREBALL");
  if (ruf.overflow) failures.push("(f) fireball search overflowed (cannot certify unsolvable)");

  // (g) DEEPENING must not FALSE-WIN after exhausting the setup ladder: a color-1
  //     ceiling pair with an ALL-WRONG-COLOUR queue [2,2,2,2]. Every colour-2 shot
  //     is a legal SETUP (pops nothing) so the iterative-deepening search walks the
  //     whole setup budget 0..4, yet the color-1 pair can never be popped (no third
  //     color-1) nor dropped (row-0 anchored). Must return no-win, no-overflow.
  var ug = L.makeEmptyBoard(6, 4);
  ug.rows[0][0] = 1; ug.rows[0][1] = 1;
  var rug = S.solve(ug, [2, 2, 2, 2], { checkAgainstTruth: false });
  if (rug.win) failures.push("(g) deepening hallucinated a win exhausting the setup ladder");
  if (rug.overflow) failures.push("(g) deepening search overflowed (cannot certify unsolvable)");

  return {
    pass: failures.length === 0,
    detail: [
      "(a) 1-shot solvable win=" + r1.win + "  (b) 2-shot solvable win=" + r2.win,
      "(c) unpoppable-color win=" + ru1.win + " overflow=" + ru1.overflow,
      "(d) budget-too-small win=" + ru2.win + "  (e) empty-queue win=" + ru3.win,
      "(f) fireball-unsolvable win=" + ruf.win + " overflow=" + ruf.overflow +
        "  (g) deepening-ladder-unsolvable win=" + rug.win + " overflow=" + rug.overflow,
      failures.length ? failures.join("\n") : "solver complete on solvable, honest on unsolvable (incl. fireball + deepening ladder)"
    ].join("\n")
  };
});

// ================================================================ CHECK 6 ==
// DIFFICULTY MODEL = BOARD SIZE + COLOUR VARIETY + BUDGET TIGHTNESS (redefined
// by the design owner). Difficulty is NO LONGER graded by deduction technique.
// Verified INDEPENDENTLY from the shipped pools:
//   - starting bubble mass strictly increases  Fizz < Froth < Foam;
//   - colour palette is exactly 3 / 4 / 5;
//   - the ball budget increases with the tier;
//   - budget SLACK over the NORMAL-PLAY minimum clear is GENEROUS for Fizz and
//     TIGHT for Foam (slack Fizz >= Froth >= Foam, and Foam is genuinely tight).
//     NORMAL-PLAY min = popping each colour-isolated cluster with one shot =
//     bubbles/2 (every planted cluster leaves 2 bubbles on the board, so the mass
//     is exactly 2*clusters). A skilled player can beat this by chaining floating
//     drops — but the budget is sized for naive per-cluster play, so slack =
//     budget - bubbles/2 is the design tightness, recomputed HERE from raw
//     bubble counts (no trust in the generator's reported numbers).

check("6. DIFFICULTY MODEL: bubbles & colours & budget scale up; Foam budget is tight", function () {
  var tiers = ["easy", "medium", "hard"];
  // SPEC (design owner, 2026-07): Fizz 16 bubbles / 3 colours / budget 13 / slack 5;
  // Froth 26 / 4 / 16 / 3; Foam 38 / 5 / 20 / 1. bubbles & budgets strictly
  // increase; slack (= budget - bubbles/2) is generous->tight 5/3/1. Every one of
  // these is recomputed HERE from the shipped board (countBubbles) and queue —
  // NOT read from any generator-reported field — and pinned to the exact spec.
  var EXPECT = {
    easy:   { colors: 3, slack: 5, bubbles: 16, budget: 13 },
    medium: { colors: 4, slack: 3, bubbles: 26, budget: 16 },
    hard:   { colors: 5, slack: 1, bubbles: 38, budget: 20 }
  };
  var stat = {};
  var failures = [];
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t], pool = POOL[tier], exp = EXPECT[tier];
    var bub = [], col = {}, bud = [], slack = [];
    for (var i = 0; i < pool.length; i++) {
      var lvl = pool[i];
      var nbub = L.countBubbles(lvl.board);         // independent occupied-cell count
      bub.push(nbub);
      col[lvl.config.colors] = 1;
      bud.push(lvl.config.budget);
      if (lvl.config.budget !== lvl.queue.length) failures.push(tier + "#" + i + ": budget != queue length");
      if (nbub % 2 !== 0) failures.push(tier + "#" + i + ": odd bubble count " + nbub + " (expected 2*clusters)");
      // NORMAL-PLAY (naive per-cluster) minimum clear = bubbles/2.
      var lslack = lvl.config.budget - nbub / 2;
      slack.push(lslack);
      // EXACT spec pin (per level, not just aggregate bounds): the whole point of
      // the redefined difficulty model is size+colours+budget, so every shipped
      // level must hit its tier's exact bubble mass, budget and slack.
      if (nbub !== exp.bubbles) failures.push(tier + "#" + i + ": bubbles " + nbub + " != spec " + exp.bubbles);
      if (lvl.config.budget !== exp.budget) failures.push(tier + "#" + i + ": budget " + lvl.config.budget + " != spec " + exp.budget);
      if (lslack !== exp.slack) failures.push(tier + "#" + i + ": slack " + lslack + " != spec " + exp.slack);
      if (lvl.config.colors !== exp.colors) failures.push(tier + "#" + i + ": colours " + lvl.config.colors + " != spec " + exp.colors);
    }
    function mn(a) { return Math.min.apply(null, a); }
    function mx(a) { return Math.max.apply(null, a); }
    function avg(a) { return a.reduce(function (s, x) { return s + x; }, 0) / a.length; }
    stat[tier] = {
      bubMin: mn(bub), bubMax: mx(bub), colours: Object.keys(col).map(Number),
      budMin: mn(bud), budMax: mx(bud), slackMin: mn(slack), slackMax: mx(slack), slackAvg: avg(slack)
    };
  }

  // size ordering (strict separation between tiers)
  if (!(stat.easy.bubMax < stat.medium.bubMin)) failures.push("bubble mass not strictly Fizz<Froth (" + stat.easy.bubMax + " !< " + stat.medium.bubMin + ")");
  if (!(stat.medium.bubMax < stat.hard.bubMin)) failures.push("bubble mass not strictly Froth<Foam (" + stat.medium.bubMax + " !< " + stat.hard.bubMin + ")");
  // colour palettes exactly 3 / 4 / 5
  if (stat.easy.colours.join() !== "3") failures.push("Fizz colours " + stat.easy.colours.join());
  if (stat.medium.colours.join() !== "4") failures.push("Froth colours " + stat.medium.colours.join());
  if (stat.hard.colours.join() !== "5") failures.push("Foam colours " + stat.hard.colours.join());
  // budget increases with tier
  if (!(stat.easy.budMax < stat.medium.budMin && stat.medium.budMax < stat.hard.budMin))
    failures.push("budgets not strictly increasing Fizz<Froth<Foam");
  // slack: generous -> tight
  if (!(stat.easy.slackMin >= stat.medium.slackMax)) failures.push("Fizz slack not >= Froth slack");
  if (!(stat.medium.slackMin >= stat.hard.slackMax)) failures.push("Froth slack not >= Foam slack");
  if (!(stat.hard.slackMax <= 2)) failures.push("Foam slack not tight (max slack " + stat.hard.slackMax + " > 2)");
  if (!(stat.easy.slackMin >= 4)) failures.push("Fizz slack not generous (min slack " + stat.easy.slackMin + " < 4)");

  return {
    pass: failures.length === 0,
    detail: [
      "Fizz : bubbles[" + stat.easy.bubMin + ".." + stat.easy.bubMax + "] colours=" + stat.easy.colours.join() + " budget[" + stat.easy.budMin + ".." + stat.easy.budMax + "] slack[" + stat.easy.slackMin + ".." + stat.easy.slackMax + "]",
      "Froth: bubbles[" + stat.medium.bubMin + ".." + stat.medium.bubMax + "] colours=" + stat.medium.colours.join() + " budget[" + stat.medium.budMin + ".." + stat.medium.budMax + "] slack[" + stat.medium.slackMin + ".." + stat.medium.slackMax + "]",
      "Foam : bubbles[" + stat.hard.bubMin + ".." + stat.hard.bubMax + "] colours=" + stat.hard.colours.join() + " budget[" + stat.hard.budMin + ".." + stat.hard.budMax + "] slack[" + stat.hard.slackMin + ".." + stat.hard.slackMax + "] (tight)",
      failures.length ? failures.join("\n") : "size, colours and budget scale up in order; Foam is biggest with the tightest budget"
    ].join("\n")
  };
});

// ================================================================ CHECK 7 ==
// COMPLETABILITY-WITHIN-BUDGET GATE (the shipped guarantee). The accept/reject
// gate is no longer technique classification — it is "clearable within the ball
// budget". For every shipped level, INDEPENDENTLY confirm:
//   - a fresh solve on the exact shipped (board, queue) WINS (no guess needed);
//   - that certified line REPLAYS to a cleared board in <= budget shots (judged
//     here via applyShot, not the solver's own replay);
//   - the generator's STORED winning line also replays clean within budget;
//   - the tier label is one of the three valid tiers.

check("7. COMPLETABILITY GATE: every shipped level clears within its ball budget", function () {
  var tiers = ["easy", "medium", "hard"];
  var checked = 0, noWin = 0, replayFail = 0, overBudget = 0, storedFail = 0, badLabel = 0, examples = [];
  var VALID = { easy: 1, medium: 1, hard: 1 };
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t];
    for (var i = 0; i < POOL[tier].length; i++) {
      var lvl = POOL[tier][i];
      checked++;
      var budget = lvl.config.budget;
      if (!VALID[lvl.tier]) { badLabel++; examples.push("#" + i + " shipped label '" + lvl.tier + "'"); }

      // fresh independent solve on the shipped board+queue
      var res = S.solve(lvl.board, lvl.queue,
        { nodeCap: G.configForTier(tier).nodeCap, checkAgainstTruth: false });
      if (!res.win) { noWin++; if (examples.length < 8) examples.push(tier + "#" + i + ": no clearing line within budget"); continue; }
      var rep = independentReplay(lvl.board, lvl.queue, res.sequence);
      if (!rep.cleared) { replayFail++; if (examples.length < 8) examples.push(tier + "#" + i + ": solved line does not clear"); continue; }
      if (rep.usedShots > budget) { overBudget++; if (examples.length < 8) examples.push(tier + "#" + i + ": clears in " + rep.usedShots + " > budget " + budget); }

      // stored line must also clear within budget
      var sRep = independentReplay(lvl.board, lvl.queue, lvl.sequence);
      if (!sRep.cleared || sRep.usedShots > budget) { storedFail++; if (examples.length < 8) examples.push(tier + "#" + i + ": stored line fails/over-budget"); }
    }
  }
  var pass = checked > 0 && noWin === 0 && replayFail === 0 && overBudget === 0 && storedFail === 0 && badLabel === 0;
  return {
    pass: pass,
    detail: [
      "levels checked=" + checked + " (easy=" + POOL.easy.length + " medium=" + POOL.medium.length + " hard=" + POOL.hard.length + ")",
      "no-clearing-line=" + noWin + ", solved-line replay fail=" + replayFail + ", OVER budget=" + overBudget,
      "stored-line fail/over-budget=" + storedFail + ", invalid tier labels=" + badLabel,
      examples.length ? examples.join("\n") : "every shipped level is provably clearable within its ball budget"
    ].join("\n")
  };
});

// CEILING-CONNECTIVITY: every shipped board must be fully anchored to the ceiling.
// A bubble not connected to row 0 would have fallen — on the starting board it
// renders as a bubble "stuck in mid-air". Connectivity is recomputed here with the
// INDEPENDENT geometric neighbours (geoNeighbors), not logic.floatingCells.
check("8. CEILING-CONNECTIVITY: no shipped board has floating (mid-air) bubbles", function () {
  var tiers = ["easy", "medium", "hard"];
  var checked = 0, withFloaters = 0, totalFloaters = 0, examples = [];
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t];
    for (var i = 0; i < POOL[tier].length; i++) {
      var board = POOL[tier][i].board, W = board.W, H = board.H;
      checked++;
      // BFS from every occupied cell in the ceiling row, over geometric neighbours.
      var seen = {}, stack = [];
      for (var c0 = 0; c0 < rowW(W, 0); c0++) if (board.rows[0][c0] !== null) { seen["0," + c0] = 1; stack.push([0, c0]); }
      while (stack.length) {
        var p = stack.pop(), nb = geoNeighbors(W, H, p[0], p[1]);
        for (var n = 0; n < nb.length; n++) {
          var pr = nb[n].split(","), rr = +pr[0], cc = +pr[1];
          if (board.rows[rr][cc] !== null && !seen[nb[n]]) { seen[nb[n]] = 1; stack.push([rr, cc]); }
        }
      }
      var floaters = 0;
      for (var r = 0; r < H; r++) for (var c = 0; c < rowW(W, r); c++)
        if (board.rows[r][c] !== null && !seen[r + "," + c]) floaters++;
      if (floaters > 0) { withFloaters++; totalFloaters += floaters; if (examples.length < 8) examples.push(tier + "#" + i + ": " + floaters + " floating"); }
    }
  }
  return {
    pass: withFloaters === 0 && checked > 0,
    detail: [
      "boards checked=" + checked,
      "boards with floating bubbles=" + withFloaters + " (must be 0), total floaters=" + totalFloaters,
      examples.length ? examples.join("\n") : "every shipped board is fully ceiling-anchored"
    ].join("\n")
  };
});

// ============================================================= POWER-UPS ==
// From here down: adversarial checks for the two power-ups (fireball row-burn,
// engine-modeled; bomb blast, NOT solver-modeled). Oracles below recompute burn
// rows / blast radii / connectivity from raw geometry — they never trust the
// same src helper under test.

// Independent "whole occupied row" oracle: the set of occupied cells in row r,
// recomputed straight from board.rows (no logic helper).
function occupiedRow(board, r) {
  var out = [];
  for (var c = 0; c < board.rows[r].length; c++) if (board.rows[r][c] !== null) out.push(r + "," + c);
  return out.sort();
}
function keyset(cells) { return cells.map(function (x) { return (x.r !== undefined) ? x.r + "," + x.c : x; }).sort().join("|"); }
function fireJSON(board) {
  // canonical string of the fire map restricted to occupied fire cells
  var keys = [];
  if (board.fire) for (var k in board.fire) if (board.fire[k]) {
    var p = k.split(","); if (board.rows[+p[0]][+p[1]] !== null) keys.push(k);
  }
  return keys.sort().join("|");
}

// ================================================================ CHECK 9 ==
// FIREBALL BURN (hand-made): popping a >=3 cluster that INCLUDES a fireball burns
// its ENTIRE row (every occupied cell), non-row bubbles remain (unless they then
// float), burnedCells == the burned NON-cluster cells. And a fireball NOT in the
// popped cluster does NOT burn.

check("9. FIREBALL BURN: cluster-with-fireball burns whole row; off-cluster fireball inert", function () {
  var failures = [];

  // (a) BURN. Row 0 = full color-2 ceiling (must all survive). Row 1 (odd, cols
  //     0..5) holds a color-1 fireball at (1,0), color-1 at (1,1),(1,2), and an
  //     unrelated color-3 at (1,4). Shot color-1 at (1,3) -> cluster
  //     {(1,0),(1,1),(1,2),(1,3)} (incl. fireball) pops -> row 1 fully burns.
  var b = L.makeEmptyBoard(7, 5);
  for (var c = 0; c < 7; c++) b.rows[0][c] = 2;         // ceiling, all survive
  b.rows[1][0] = 1; L.setFire(b, 1, 0, true);           // fireball
  b.rows[1][1] = 1; b.rows[1][2] = 1;
  b.rows[1][4] = 3;                                      // non-cluster row occupant
  // independent whole-row set AFTER the shot lands (the shot itself occupies row 1).
  var rowOccBefore = occupiedRow(b, 1).concat(["1,3"]).sort();
  var res = L.applyShot(b, { r: 1, c: 3 }, 1);

  // cluster is exactly the 4 color-1 cells
  var wantPop = keyset([{ r: 1, c: 0 }, { r: 1, c: 1 }, { r: 1, c: 2 }, { r: 1, c: 3 }]);
  if (keyset(res.poppedCells) !== wantPop) failures.push("(a) poppedCells=" + keyset(res.poppedCells) + " want " + wantPop);
  if (res.popped !== 4) failures.push("(a) popped=" + res.popped + " want 4");
  // whole row 1 removed (independent scan of the returned board)
  var stillInRow1 = occupiedRow(res.board, 1);
  if (stillInRow1.length !== 0) failures.push("(a) row 1 not fully burned, remaining=" + stillInRow1.join(","));
  // burnedCells == burned NON-cluster cells == just (1,4)
  if (keyset(res.burnedCells) !== "1,4") failures.push("(a) burnedCells=" + keyset(res.burnedCells) + " want 1,4");
  if (res.burned !== 1) failures.push("(a) burned=" + res.burned + " want 1");
  // whole-row union: cluster-in-row + burned == original occupied row exactly
  var union = {}; res.poppedCells.forEach(function (p) { if (p.r === 1) union[p.r + "," + p.c] = 1; });
  res.burnedCells.forEach(function (p) { union[p.r + "," + p.c] = 1; });
  if (Object.keys(union).sort().join("|") !== rowOccBefore.join("|"))
    failures.push("(a) removed-row-set " + Object.keys(union).sort().join("|") + " != original occupied row " + rowOccBefore.join("|"));
  // non-row bubbles (row 0) all survive; no drops
  var row0 = occupiedRow(res.board, 0);
  if (row0.length !== 7) failures.push("(a) ceiling row 0 disturbed, survivors=" + row0.length + "/7");
  if (res.dropped !== 0) failures.push("(a) dropped=" + res.dropped + " want 0 (nothing should float)");

  // (b) OFF-CLUSTER FIREBALL INERT. Fireball color-1 at (0,5) is NOT in the popped
  //     color-2 cluster -> no burn. Shot color-2 at (1,0) pops {(1,0),(0,0),(0,1)}.
  var b2 = L.makeEmptyBoard(7, 4);
  b2.rows[0][0] = 2; b2.rows[0][1] = 2;
  b2.rows[0][5] = 1; L.setFire(b2, 0, 5, true);         // off-cluster fireball
  b2.rows[0][6] = 3;
  var res2 = L.applyShot(b2, { r: 1, c: 0 }, 2);
  if (res2.popped !== 3) failures.push("(b) popped=" + res2.popped + " want 3");
  if (res2.burned !== 0) failures.push("(b) burned=" + res2.burned + " want 0 (off-cluster fireball must NOT ignite)");
  if (keyset(res2.burnedCells) !== "") failures.push("(b) burnedCells not empty: " + keyset(res2.burnedCells));
  if (res2.board.rows[0][5] !== 1 || !L.isFire(res2.board, 0, 5)) failures.push("(b) off-cluster fireball was removed/altered");
  if (res2.board.rows[0][6] !== 3) failures.push("(b) unrelated (0,6) removed — a spurious burn occurred");

  return {
    pass: failures.length === 0,
    detail: [
      "(a) burn: popped=" + res.popped + " burnedCells=[" + keyset(res.burnedCells) + "] row1-remaining=" + stillInRow1.length + " ceiling-survivors=" + row0.length + "/7",
      "(b) inert: popped=" + res2.popped + " burned=" + res2.burned + " fireball(0,5) intact=" + (res2.board.rows[0][5] === 1),
      failures.length ? failures.join("\n") : "row-burn removes exactly the whole row; off-cluster fireball stays inert"
    ].join("\n")
  };
});

// =============================================================== CHECK 10 ==
// FIREBALL CHAIN: a single popped cluster that spans TWO rows, each carrying a
// fireball, drives both rows to a burn fixpoint (both rows fully removed) and
// terminates (no infinite loop). Burned NON-cluster cells in BOTH rows appear
// in burnedCells.

check("10. FIREBALL CHAIN: two-row cluster burns both rows to a terminating fixpoint", function () {
  var failures = [];

  // Vertical color-1 cluster (0,0)-(1,0)-(2,0). Preset (0,0) and (2,0) as
  //   fireballs; shoot color-1 into the gap (1,0). Cluster {(0,0),(1,0),(2,0)}
  //   ignites rows 0 AND 2. Each row carries an extra non-cluster occupant that
  //   must be burned: (0,3)=2 and (2,3)=3.
  var b = L.makeEmptyBoard(7, 5);
  b.rows[0][0] = 1; L.setFire(b, 0, 0, true);
  b.rows[2][0] = 1; L.setFire(b, 2, 0, true);
  b.rows[0][3] = 2;                 // non-cluster occupant of row 0
  b.rows[2][3] = 3;                 // non-cluster occupant of row 2
  var occ0 = occupiedRow(b, 0), occ2 = occupiedRow(b, 2);

  var completed = false, res = null;
  try { res = L.applyShot(b, { r: 1, c: 0 }, 1); completed = true; }
  catch (e) { failures.push("applyShot threw (possible non-termination/other): " + e); }

  if (completed) {
    var wantPop = keyset([{ r: 0, c: 0 }, { r: 1, c: 0 }, { r: 2, c: 0 }]);
    if (keyset(res.poppedCells) !== wantPop) failures.push("poppedCells=" + keyset(res.poppedCells) + " want " + wantPop);
    // both rows fully removed
    if (occupiedRow(res.board, 0).length !== 0) failures.push("row 0 not fully burned: " + occupiedRow(res.board, 0).join(","));
    if (occupiedRow(res.board, 2).length !== 0) failures.push("row 2 not fully burned: " + occupiedRow(res.board, 2).join(","));
    // burnedCells contains the two non-cluster occupants (and only real removals)
    var bset = keyset(res.burnedCells);
    if (bset.indexOf("0,3") < 0 || bset.indexOf("2,3") < 0) failures.push("burnedCells missing (0,3)/(2,3): " + bset);
    // independent whole-row check: union(cluster-in-row, burned-in-row) == original
    ["0", "2"].forEach(function (rs) {
      var rr = +rs, want = (rr === 0 ? occ0 : occ2).join("|"), got = {};
      res.poppedCells.forEach(function (p) { if (p.r === rr) got[p.r + "," + p.c] = 1; });
      res.burnedCells.forEach(function (p) { if (p.r === rr) got[p.r + "," + p.c] = 1; });
      if (Object.keys(got).sort().join("|") !== want) failures.push("row " + rr + " removed-set " + Object.keys(got).sort().join("|") + " != " + want);
    });
    // no leftover fireball flags anywhere on the returned board
    if (fireJSON(res.board) !== "") failures.push("stale fire flags remain: " + fireJSON(res.board));
  }

  return {
    pass: failures.length === 0,
    detail: [
      "cluster spans rows {0,1,2}; fireballs at (0,0),(2,0)",
      completed ? ("terminated OK: popped=" + res.popped + " burned=" + res.burned + " burnedCells=[" + keyset(res.burnedCells) + "] row0-left=" + occupiedRow(res.board, 0).length + " row2-left=" + occupiedRow(res.board, 2).length) : "applyShot did NOT return",
      failures.length ? failures.join("\n") : "both fireball rows burned to a fixpoint; terminated cleanly"
    ].join("\n")
  };
});

// =============================================================== CHECK 11 ==
// FIREBALL PLAIN DROP: a fireball that is DISCONNECTED by a pop and falls as a
// floater must NOT burn its row. An independently-anchored bubble in that same
// row must survive (proving no burn happened) while the fireball appears in
// droppedCells, not burnedCells.

check("11. FIREBALL DROP: a fireball that merely floats/drops does NOT ignite its row", function () {
  var failures = [];

  // Cluster A: color-1 (0,0),(1,0); shot color-1 (0,1) -> pops {(0,0),(0,1),(1,0)}.
  // Hanging group B: color-3 (2,0)[FIREBALL],(3,0), anchored ONLY through (1,0);
  //   once A pops, B floats and drops.
  // Independent anchor in row 2: color-4 column (0,3),(1,3),(2,3) keeps (2,3)
  //   ceiling-anchored; it must SURVIVE (a burn of row 2 would wrongly remove it).
  var b = L.makeEmptyBoard(6, 5);
  b.rows[0][0] = 1; b.rows[1][0] = 1;                 // cluster A seeds
  b.rows[2][0] = 3; L.setFire(b, 2, 0, true);         // fireball in the hanging group
  b.rows[3][0] = 3;
  b.rows[0][3] = 4; b.rows[1][3] = 4; b.rows[2][3] = 4; // independent anchored column

  // fixture sanity via INDEPENDENT anchoring oracle
  var anchoredBefore = geoAnchored(b);
  if (!anchoredBefore["2,0"] || !anchoredBefore["3,0"]) failures.push("fixture: hanging group not anchored pre-shot");
  if (!anchoredBefore["2,3"]) failures.push("fixture: independent column not anchored pre-shot");

  var res = L.applyShot(b, { r: 0, c: 1 }, 1);
  if (res.popped !== 3) failures.push("popped=" + res.popped + " want 3");
  if (res.burned !== 0) failures.push("burned=" + res.burned + " want 0 (a dropped fireball must not ignite)");
  if (keyset(res.burnedCells) !== "") failures.push("burnedCells not empty: " + keyset(res.burnedCells));
  // fireball dropped, not burned
  if (keyset(res.droppedCells).indexOf("2,0") < 0 || keyset(res.droppedCells).indexOf("3,0") < 0)
    failures.push("droppedCells missing hanging group: " + keyset(res.droppedCells));
  // independent anchor survived -> row 2 was NOT burned
  if (res.board.rows[2][3] !== 4) failures.push("(2,3) removed — row 2 was wrongly BURNED instead of a plain drop");
  if (res.board.rows[0][3] !== 4 || res.board.rows[1][3] !== 4) failures.push("independent color-4 column disturbed");
  // independent floater confirmation: after removing popped cells, our BFS says
  // exactly the hanging group floats.
  var after = L.cloneBoard(b);
  after.rows[0][0] = null; after.rows[0][1] = null; after.rows[1][0] = null;
  var anch = geoAnchored(after), indepFloat = [];
  L.forEachCell(after, function (r, cc, v) { if (v !== null && !anch[r + "," + cc]) indepFloat.push(r + "," + cc); });
  if (indepFloat.sort().join("|") !== ["2,0", "3,0"].sort().join("|"))
    failures.push("independent floater set=" + indepFloat.join("|") + " want 2,0|3,0");

  return {
    pass: failures.length === 0,
    detail: [
      "popped=" + res.popped + " dropped=" + res.dropped + " burned=" + res.burned,
      "droppedCells=[" + keyset(res.droppedCells) + "]  independent-anchor (2,3) survived=" + (res.board.rows[2][3] === 4),
      failures.length ? failures.join("\n") : "the floating fireball fell without burning its row; anchored neighbour survived"
    ].join("\n")
  };
});

// =============================================================== CHECK 12 ==
// applyShot PURITY WITH FIREBALLS: over many random fireball-laden shots the
// input board (colours AND fire map) is never mutated, and the returned board is
// a distinct object.

check("12. applyShot PURITY (fireballs): input colours+fire map never mutated", function () {
  var rng = RNG.makeRng("bubble-fire-purity");
  var runs = 0, mutated = 0, sameRef = 0, hadFire = 0, examples = [];
  for (var it = 0; it < 500; it++) {
    var W = 4 + RNG.randInt(rng, 5), H = 4 + RNG.randInt(rng, 6);
    var b = randBoard(W, H, 3, rng, 0.45);
    // sprinkle fireballs on occupied cells
    var occ = [];
    L.forEachCell(b, function (r, c, v) { if (v !== null) occ.push([r, c]); });
    var fireN = Math.min(occ.length, RNG.randInt(rng, 4));
    RNG.shuffle(occ, rng);
    for (var f = 0; f < fireN; f++) L.setFire(b, occ[f][0], occ[f][1], true);
    if (L.countFire(b) > 0) hadFire++;
    var legal = L.legalLandingCells(b);
    if (!legal.length) continue;
    var cell = legal[RNG.randInt(rng, legal.length)];
    var beforeSer = serial(b), beforeFire = fireJSON(b);
    var res = L.applyShot(b, { r: cell.r, c: cell.c }, 1 + RNG.randInt(rng, 3));
    runs++;
    if (serial(b) !== beforeSer || fireJSON(b) !== beforeFire) {
      mutated++;
      if (examples.length < 5) examples.push(W + "x" + H + " ser/fire changed");
    }
    if (res.board === b) sameRef++;
  }
  var pass = runs > 0 && mutated === 0 && sameRef === 0 && hadFire > 0;
  return {
    pass: pass,
    detail: [
      "runs=" + runs + " (with-fireballs=" + hadFire + ")  mutated=" + mutated + "  returned-same-ref=" + sameRef,
      failures0(examples),
      pass ? "applyShot is pure under fireball-laden inputs" : ""
    ].filter(Boolean).join("\n")
  };
});
function failures0(a) { return a.length ? a.join("\n") : ""; }

// =============================================================== CHECK 13 ==
// SERIALIZE IDENTITY: boards identical in COLOURS but differing in which cells
// are fireballs MUST serialize differently (else the solver's memo could conflate
// distinct states). Also: a fire flag on an EMPTY cell is inert.

check("13. SERIALIZE IDENTITY: fireball flag changes the serialized board key", function () {
  var failures = [];

  // (a) same colour, one fire vs none -> different keys
  var p = L.makeEmptyBoard(3, 3); p.rows[0][0] = 1;
  var q = L.cloneBoard(p); L.setFire(q, 0, 0, true);
  if (serial(p) === serial(q)) failures.push("(a) fireball flag did not change serialize: " + serial(p));
  if (serial(q).indexOf("A") < 0) failures.push("(a) colour-1 fireball did not serialize as 'A': " + serial(q));

  // (b) same colours, fireball on DIFFERENT cell -> different keys
  var x = L.makeEmptyBoard(3, 3); x.rows[0][0] = 1; x.rows[0][1] = 1;
  var y = L.cloneBoard(x);
  L.setFire(x, 0, 0, true);   // "A1..."
  L.setFire(y, 0, 1, true);   // "1A..."
  if (serial(x) === serial(y)) failures.push("(b) different fireball cell gave same key: " + serial(x));

  // (c) fire flag on an EMPTY cell must be inert (isFire false, key unchanged)
  var z = L.makeEmptyBoard(3, 3); z.rows[0][0] = 1;
  var base = serial(z);
  L.setFire(z, 1, 0, true);   // (1,0) is empty
  if (L.isFire(z, 1, 0)) failures.push("(c) isFire true on an empty cell");
  if (serial(z) !== base) failures.push("(c) empty-cell fire flag changed serialize: " + serial(z) + " vs " + base);

  // (d) colours all equal but fire differs -> keys differ (fuzz)
  var rng = RNG.makeRng("bubble-serial-fuzz"), fuzz = 0, collide = 0;
  for (var it = 0; it < 200; it++) {
    var W = 3 + RNG.randInt(rng, 5), H = 3 + RNG.randInt(rng, 5);
    var b = randBoard(W, H, 4, rng, 0.5);
    var occ = []; L.forEachCell(b, function (r, c, v) { if (v !== null) occ.push([r, c]); });
    if (occ.length < 2) continue;
    var b1 = L.cloneBoard(b), b2 = L.cloneBoard(b);
    var i1 = occ[RNG.randInt(rng, occ.length)], i2;
    do { i2 = occ[RNG.randInt(rng, occ.length)]; } while (i2 === i1 && occ.length > 1);
    L.setFire(b1, i1[0], i1[1], true);
    L.setFire(b2, i2[0], i2[1], true);
    if (i1[0] === i2[0] && i1[1] === i2[1]) continue;   // same cell -> same key OK
    fuzz++;
    if (serial(b1) === serial(b2)) { collide++; if (failures.length < 6) failures.push("(d) collide W" + W + "H" + H); }
  }
  if (collide > 0) failures.push("(d) " + collide + " colour-identical/fire-different collisions");

  return {
    pass: failures.length === 0,
    detail: [
      "(a) plain=" + serial(p) + " fire=" + serial(q),
      "(b) A1-vs-1A distinct=" + (serial(x) !== serial(y)),
      "(c) empty-cell fire inert=" + (!L.isFire(z, 1, 0) && serial(z) === base),
      "(d) fuzz pairs=" + fuzz + " collisions=" + collide,
      failures.length ? failures.join("\n") : "fireball placement is always part of the board identity"
    ].join("\n")
  };
});

// =============================================================== CHECK 14 ==
// bombBlast CORRECTNESS: removes exactly the occupied cells within `radius`
// (Euclidean centre distance, INDEPENDENTLY recomputed), regardless of colour;
// drops the correct floaters; is PURE; and ONLY ever removes (never adds a
// bubble, never recolours a survivor).

check("14. bombBlast: radius removal (indep. distance) + colour-blind + drops + purity", function () {
  var failures = [];

  // Independent radius oracle from geometric cell centres.
  function oracleBlast(board, center, radius) {
    var cc = ctr(center.r, center.c), rad2 = radius * radius + 1e-9, hit = [];
    for (var r = 0; r < board.H; r++) for (var c = 0; c < board.rows[r].length; c++) {
      if (board.rows[r][c] === null) continue;
      var p = ctr(r, c), dx = p.x - cc.x, dy = p.y - cc.y;
      if (dx * dx + dy * dy <= rad2) hit.push(r + "," + c);
    }
    return hit.sort();
  }

  // (a) mixed-colour cluster around centre (2,3), radius 1.0.
  var b = L.makeEmptyBoard(7, 5);
  b.rows[0][2] = 1; b.rows[0][3] = 2; b.rows[0][4] = 3;
  b.rows[1][2] = 4; b.rows[1][3] = 5;
  b.rows[2][2] = 1; b.rows[2][3] = 2; b.rows[2][4] = 3;
  var beforeSer = serial(b), beforeN = L.countBubbles(b);
  var res = L.bombBlast(b, { r: 2, c: 3 }, 1.0);
  var oracle = oracleBlast(b, { r: 2, c: 3 }, 1.0);
  if (keyset(res.poppedCells) !== oracle.join("|")) failures.push("(a) popped=" + keyset(res.poppedCells) + " oracle=" + oracle.join("|"));
  // colour-blind: the removed set spans multiple colours
  var colors = {}; res.poppedCells.forEach(function (p) { colors[b.rows[p.r][p.c]] = 1; });
  if (Object.keys(colors).length < 2) failures.push("(a) blast not exercising colour-blind removal (colours=" + Object.keys(colors).join(",") + ")");
  // survivors unchanged & only-removes
  if (L.countBubbles(res.board) !== beforeN - res.popped - res.droppedCells.length)
    failures.push("(a) bubble accounting off: before=" + beforeN + " after=" + L.countBubbles(res.board) + " popped=" + res.popped + " dropped=" + res.droppedCells.length);
  L.forEachCell(res.board, function (r, c, v) {
    if (v !== null && v !== b.rows[r][c]) failures.push("(a) survivor recoloured at " + r + "," + c);
  });
  // purity
  if (serial(b) !== beforeSer) failures.push("(a) bombBlast mutated input board");
  if (res.board === b) failures.push("(a) bombBlast returned same board ref");

  // (b) DROP via bomb: removing a single ceiling anchor drops the column below.
  var b2 = L.makeEmptyBoard(6, 5);
  b2.rows[0][0] = 1; b2.rows[1][0] = 1; b2.rows[2][0] = 1; b2.rows[3][0] = 1;
  var res2 = L.bombBlast(b2, { r: 0, c: 0 }, 0.6);
  if (keyset(res2.poppedCells) !== "0,0") failures.push("(b) popped=" + keyset(res2.poppedCells) + " want just 0,0");
  if (keyset(res2.droppedCells) !== keyset([{ r: 1, c: 0 }, { r: 2, c: 0 }, { r: 3, c: 0 }]))
    failures.push("(b) dropped=" + keyset(res2.droppedCells) + " want 1,0|2,0|3,0");
  if (!L.isCleared(res2.board)) failures.push("(b) board not cleared after anchor blast + drop");
  // independent floater confirmation
  var after = L.cloneBoard(b2); after.rows[0][0] = null;
  var anch = geoAnchored(after), fl = [];
  L.forEachCell(after, function (r, c, v) { if (v !== null && !anch[r + "," + c]) fl.push(r + "," + c); });
  if (fl.sort().join("|") !== ["1,0", "2,0", "3,0"].join("|")) failures.push("(b) independent floaters=" + fl.join("|"));

  // (c) fuzz: purity + only-removes + oracle radius match over random boards.
  var rng = RNG.makeRng("bubble-bomb-fuzz");
  var fuzz = 0, mut = 0, added = 0, recol = 0, radMiss = 0;
  for (var it = 0; it < 400; it++) {
    var W = 4 + RNG.randInt(rng, 6), H = 4 + RNG.randInt(rng, 6);
    var fb = randBoard(W, H, 4, rng, 0.5);
    var occ = []; L.forEachCell(fb, function (r, c, v) { if (v !== null) occ.push([r, c]); });
    if (!occ.length) continue;
    var ctrCell = occ[RNG.randInt(rng, occ.length)];
    var radius = 0.4 + rng() * 2.2;
    var bser = serial(fb), bn = L.countBubbles(fb);
    var rr = L.bombBlast(fb, { r: ctrCell[0], c: ctrCell[1] }, radius);
    fuzz++;
    if (serial(fb) !== bser) mut++;
    if (L.countBubbles(rr.board) > bn) added++;               // must never add
    if (L.countBubbles(rr.board) !== bn - rr.popped - rr.droppedCells.length) added++;
    L.forEachCell(rr.board, function (r, c, v) { if (v !== null && v !== fb.rows[r][c]) recol++; });
    if (keyset(rr.poppedCells) !== oracleBlast(fb, { r: ctrCell[0], c: ctrCell[1] }, radius).join("|")) radMiss++;
  }
  if (mut > 0) failures.push("(c) purity violations=" + mut);
  if (added > 0) failures.push("(c) bubble-count grew or mis-accounted on " + added + " runs");
  if (recol > 0) failures.push("(c) survivor recolour events=" + recol);
  if (radMiss > 0) failures.push("(c) radius-removal disagreements vs oracle=" + radMiss);

  return {
    pass: failures.length === 0,
    detail: [
      "(a) hand blast popped=" + res.popped + " colours=" + Object.keys(colors).join(",") + " (colour-blind) purity-ok=" + (serial(b) === beforeSer),
      "(b) anchor blast popped=1 dropped=" + res2.droppedCells.length + " cleared=" + L.isCleared(res2.board),
      "(c) fuzz runs=" + fuzz + " mutated=" + mut + " added/misaccount=" + added + " recoloured=" + recol + " radius-mismatch=" + radMiss,
      failures.length ? failures.join("\n") : "bombBlast removes exactly the radius set, colour-blind, pure, monotonic"
    ].join("\n")
  };
});

// =============================================================== CHECK 15 ==
// SOLVER SOUNDNESS *WITH FIREBALLS*: the shared pools now carry fireballs. Assert
// they actually do (else this check is vacuous), then FRESH-solve each level with
// the solver's self-check DISABLED and REPLAY the winning line here through
// applyShot (real burns and all). Every line must clear.

check("15. SOLVER SOUNDNESS w/ FIREBALLS: fresh solve replays to a clear (pools carry fire)", function () {
  var tiers = ["easy", "medium", "hard"];
  var expectK = { easy: 1, medium: 2, hard: 3 };
  var solved = 0, nullWins = 0, replayFail = 0, noFire = 0, burnsSeen = 0, examples = [];
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t];
    for (var i = 0; i < POOL[tier].length; i++) {
      var lvl = POOL[tier][i];
      if (L.countFire(lvl.board) === 0) { noFire++; examples.push(tier + "#" + i + ": pool level has NO fireballs (check would be vacuous)"); }
      var res = S.solve(lvl.board, lvl.queue, { nodeCap: G.configForTier(tier).nodeCap, checkAgainstTruth: false });
      if (!res.win) { nullWins++; examples.push(tier + "#" + i + ": no win"); continue; }
      solved++;
      // independent replay that also tallies burns actually triggered
      var b = L.cloneBoard(lvl.board), cleared = false, burns = 0;
      for (var s = 0; s < res.sequence.length; s++) {
        var shot = res.sequence[s];
        var legal = L.legalLandingCells(b), ok = false;
        for (var j = 0; j < legal.length; j++) if (legal[j].r === shot.r && legal[j].c === shot.c) { ok = true; break; }
        if (!ok) break;
        var ap = L.applyShot(b, { r: shot.r, c: shot.c }, lvl.queue[s]);
        burns += ap.burned || 0; b = ap.board;
        if (L.isCleared(b)) { cleared = true; break; }
      }
      if (burns > 0) burnsSeen++;
      if (!cleared) { replayFail++; if (examples.length < 6) examples.push(tier + "#" + i + ": replay NOT cleared"); }
    }
  }
  var pass = solved > 0 && nullWins === 0 && replayFail === 0 && noFire === 0;
  return {
    pass: pass,
    detail: [
      "levels solved fresh=" + solved + " (null-wins=" + nullWins + ", pool-levels-without-fire=" + noFire + ")",
      "independent replay failures=" + replayFail + "; winning lines that actually triggered >=1 burn=" + burnsSeen,
      examples.length ? examples.slice(0, 6).join("\n") : "every fireball-laden level's certified line independently clears"
    ].join("\n")
  };
});

// =============================================================== CHECK 16 ==
// GENERATOR FIREBALL FIDELITY: every shipped level carries EXACTLY its tier's K
// fireballs (easy 1 / medium 2 / hard 3), every fireball sits on an occupied
// cell, and fireCells agrees with countFire. Reports the K distribution.
// (classify==tier WITH fireballs is asserted in CHECK 7 on this same pool.)

check("16. GENERATOR FIREBALL FIDELITY: countFire==K, all on occupied cells", function () {
  var tiers = ["easy", "medium", "hard"];
  var expectK = { easy: 1, medium: 2, hard: 3 };
  var checked = 0, badK = 0, offOccupied = 0, mapMismatch = 0, examples = [];
  var dist = { easy: {}, medium: {}, hard: {} };
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t], want = expectK[tier];
    for (var i = 0; i < POOL[tier].length; i++) {
      var lvl = POOL[tier][i]; checked++;
      var k = L.countFire(lvl.board);
      dist[tier][k] = (dist[tier][k] || 0) + 1;
      if (k !== want) { badK++; if (examples.length < 8) examples.push(tier + "#" + i + ": countFire=" + k + " want " + want); }
      // every fireball key must be an occupied cell
      var fkeys = [];
      for (var key in lvl.board.fire) if (lvl.board.fire[key]) {
        fkeys.push(key);
        var p = key.split(","), r = +p[0], c = +p[1];
        if (!L.isOccupied(lvl.board, r, c)) { offOccupied++; if (examples.length < 8) examples.push(tier + "#" + i + ": fireball on empty cell " + key); }
      }
      // fireCells (shipped) should match the occupied fire set
      var shipped = (lvl.fireCells || []).map(function (p) { return p.r + "," + p.c; }).sort().join("|");
      var occFire = fkeys.filter(function (key) { var p = key.split(","); return L.isOccupied(lvl.board, +p[0], +p[1]); }).sort().join("|");
      if (shipped !== occFire) { mapMismatch++; if (examples.length < 8) examples.push(tier + "#" + i + ": fireCells[" + shipped + "] != fireMap[" + occFire + "]"); }
    }
  }
  function fmt(d) { return Object.keys(d).sort().map(function (k) { return "K=" + k + ":" + d[k]; }).join(" "); }
  var pass = checked > 0 && badK === 0 && offOccupied === 0 && mapMismatch === 0;
  return {
    pass: pass,
    detail: [
      "levels checked=" + checked + "  wrong-K=" + badK + "  fireballs-on-empty=" + offOccupied + "  fireCells/fireMap mismatch=" + mapMismatch,
      "K distribution  easy[" + fmt(dist.easy) + "]  medium[" + fmt(dist.medium) + "]  hard[" + fmt(dist.hard) + "]",
      examples.length ? examples.join("\n") : "every shipped level carries exactly its tier's K fireballs, all on occupied cells"
    ].join("\n")
  };
});

// =============================================================== CHECK 17 ==
// CEILING-CONNECTIVITY ON FIRE-LADEN BOARDS: re-confirm (via the INDEPENDENT
// geometric BFS) that the fireball-carrying shipped boards have zero mid-air
// bubbles, and additionally that every FIREBALL cell is itself ceiling-anchored.

check("17. FIRE-BOARD CONNECTIVITY: no floaters + every fireball is ceiling-anchored", function () {
  var tiers = ["easy", "medium", "hard"];
  var checked = 0, withFloaters = 0, fireChecked = 0, fireFloating = 0, examples = [];
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t];
    for (var i = 0; i < POOL[tier].length; i++) {
      var board = POOL[tier][i].board; checked++;
      var anch = geoAnchored(board);   // independent BFS from the ceiling row
      var floaters = 0;
      for (var r = 0; r < board.H; r++) for (var c = 0; c < board.rows[r].length; c++)
        if (board.rows[r][c] !== null && !anch[r + "," + c]) floaters++;
      if (floaters > 0) { withFloaters++; if (examples.length < 8) examples.push(tier + "#" + i + ": " + floaters + " floating"); }
      // every fireball must be anchored (a mid-air fireball would be illegal too)
      for (var key in board.fire) if (board.fire[key]) {
        var p = key.split(","), rr = +p[0], cc = +p[1];
        if (board.rows[rr][cc] === null) continue;
        fireChecked++;
        if (!anch[key]) { fireFloating++; if (examples.length < 8) examples.push(tier + "#" + i + ": fireball " + key + " not anchored"); }
      }
    }
  }
  var pass = checked > 0 && withFloaters === 0 && fireFloating === 0 && fireChecked > 0;
  return {
    pass: pass,
    detail: [
      "fire-laden boards checked=" + checked + "  boards-with-floaters=" + withFloaters + " (must be 0)",
      "fireball cells checked=" + fireChecked + "  fireballs floating (mid-air)=" + fireFloating + " (must be 0)",
      examples.length ? examples.join("\n") : "every fire-laden board is fully anchored; every fireball hangs from the ceiling"
    ].join("\n")
  };
});

// =============================================================== CHECK 18 ==
// COMPLETABILITY GATE IS NON-TRIVIAL (the gate does real work). The shipped
// guarantee is "clearable, drawing the queue in order, within the ball budget".
// A meaningless gate would be satisfied no matter how tight the budget. We prove
// it is binding on the SAME shipped boards, two directions:
//   (SUFFICIENT) 100% of shipped (board, shipped-queue) clear within budget by an
//                INDEPENDENT solve + our own applyShot replay (whole pool).
//   (NECESSARY / over-tight) drastically tighten the budget by TRUNCATING the
//                shipped queue to its first 3 balls and re-solve. Because search
//                depth == queue length, a depth-3 solve EXHAUSTS quickly, so the
//                "no win" is a GENUINE proof (overflow==0, not a node-cap
//                artifact) — the board is provably NOT clearable within that
//                tightened budget. Assert this genuinely bites: Froth/Foam are
//                100% unclearable in 3 shots and overall not-all-clear. This shows
//                completability-within-budget is a real constraint, not vacuous.
//
// AUDIT NOTE (why NOT "budget-1"): a budget-1 / tail-truncated shipped queue was
// tested and REJECTED as a tautology. The queue is (clearing-colour prefix)+(slack
// padding); dropping trailing padding leaves the whole clearing prefix intact so
// it ALWAYS still clears (empirically 100%, every tier). Fireball burns shorten
// real clears far below budget (Foam min-clear seen as low as 7 vs budget 20), so
// no near-budget tail-truncation bites. A hard truncation (to 3) is the honest,
// FAST, GENUINE (exhaustive, not cap-bounded) "tighter budget genuinely fails".

check("18. COMPLETABILITY NON-TRIVIAL: shipped clears 100%; a tightened (trunc-3) budget genuinely fails", function () {
  var tiers = ["easy", "medium", "hard"];
  var TRUNC = 3;
  var shippedOK = 0, shippedTotal = 0, shippedFail = 0;
  var otClear = {}, otNoWin = {}, otOverflow = {}, otTotal = {}, examples = [];
  for (var t = 0; t < tiers.length; t++) {
    var tier = tiers[t]; otClear[tier] = 0; otNoWin[tier] = 0; otOverflow[tier] = 0; otTotal[tier] = 0;
    var cfg = G.configForTier(tier);
    for (var i = 0; i < POOL[tier].length; i++) {
      var lvl = POOL[tier][i], budget = lvl.config.budget;

      // (SUFFICIENT) shipped queue: fresh independent solve + our own applyShot replay
      shippedTotal++;
      var rs = S.solve(lvl.board, lvl.queue, { nodeCap: cfg.nodeCap, checkAgainstTruth: false });
      var repS = rs.win ? independentReplay(lvl.board, lvl.queue, rs.sequence) : { cleared: false };
      if (repS.cleared && repS.usedShots <= budget) shippedOK++;
      else { shippedFail++; if (examples.length < 6) examples.push(tier + "#" + i + ": SHIPPED queue did not clear within budget"); }

      // (NECESSARY / over-tight) truncate the SAME queue to 3 balls -> genuine,
      // shallow, fast solve. Not clearable == the gate is binding at that budget.
      otTotal[tier]++;
      var qt = lvl.queue.slice(0, TRUNC);
      var rt = S.solve(lvl.board, qt, { nodeCap: cfg.nodeCap, checkAgainstTruth: false });
      if (rt.overflow) otOverflow[tier]++;           // undecided (must be 0 -> proofs are genuine)
      else if (rt.win && independentReplay(lvl.board, qt, rt.sequence).cleared) otClear[tier]++;
      else otNoWin[tier]++;                           // GENUINE proof: unclearable in 3 shots
    }
  }
  var otClearAll = otClear.easy + otClear.medium + otClear.hard;
  var otNoWinAll = otNoWin.easy + otNoWin.medium + otNoWin.hard;
  var otOverflowAll = otOverflow.easy + otOverflow.medium + otOverflow.hard;
  var otTotalAll = otTotal.easy + otTotal.medium + otTotal.hard;

  var failures = [];
  // SUFFICIENT: every shipped level clears within budget
  if (!(shippedTotal > 0 && shippedFail === 0)) failures.push("shipped-queue completability not 100% (" + shippedOK + "/" + shippedTotal + ")");
  // GENUINE: every over-tight verdict must be DECIDED (no cap artifacts)
  if (otOverflowAll !== 0) failures.push("over-tight solves overflowed (" + otOverflowAll + ") -> not genuine proofs; raise cap or shorten trunc");
  // NECESSARY: the tightened budget must genuinely bite -> not all clearable
  if (!(otNoWinAll > 0 && otClearAll < otTotalAll)) failures.push("truncated (over-tight) queue still cleared EVERY board -> completability gate is trivial");
  // and the two bigger tiers are PROVABLY unclearable in 3 shots (their mass
  // cannot be removed that fast even with fireball burns).
  if (otClear.medium !== 0) failures.push("Froth cleared in 3 shots on " + otClear.medium + " boards (expected 0)");
  if (otClear.hard !== 0) failures.push("Foam cleared in 3 shots on " + otClear.hard + " boards (expected 0)");

  return {
    pass: failures.length === 0,
    detail: [
      "SUFFICIENT: shipped-queue clears within budget = " + shippedOK + "/" + shippedTotal + " (fails=" + shippedFail + ")",
      "NECESSARY (budget tightened to " + TRUNC + " balls): GENUINELY-unclearable / clears / overflow per tier",
      "   easy=" + otNoWin.easy + "/" + otClear.easy + "/" + otOverflow.easy +
        "  medium=" + otNoWin.medium + "/" + otClear.medium + "/" + otOverflow.medium +
        "  hard=" + otNoWin.hard + "/" + otClear.hard + "/" + otOverflow.hard +
        "   (all decided: overflow=" + otOverflowAll + ")",
      failures.length ? failures.join("\n") : "completability is binding: shipped=100% within budget, but a tightened budget is PROVABLY not clearable (Froth/Foam 100% fail)"
    ].join("\n")
  };
});

// =============================================================== CHECK 19 ==
// SOUNDNESS SWEEP (independent of the gate/generator): solve THOUSANDS of random
// fireball-laden (board, queue) pairs with the solver's OWN self-check ON
// (checkAgainstTruth:true -> any unsound win throws inside solve) AND additionally
// REPLAY every reported win here through applyShot. ZERO contradictions allowed —
// one hallucinated win means the "no-guess / sound win" guarantee is a lie. This
// directly stresses the reworked iterative-deepening solve() for false wins across
// a huge, structurally-varied board population the generator never produces.

check("19. SOUNDNESS SWEEP: thousands of random fireball boards, zero hallucinated wins", function () {
  var rng = RNG.makeRng("bubble-soundness-sweep");
  var N = 2000;
  var decided = 0, overflow = 0, wins = 0, withFire = 0, contradictions = 0, threw = 0, examples = [];
  for (var it = 0; it < N; it++) {
    var W = 4 + RNG.randInt(rng, 3), H = 4 + RNG.randInt(rng, 3);
    var colors = 2 + RNG.randInt(rng, 3);
    var b = randBoard(W, H, colors, rng, 0.3 + rng() * 0.3);
    // sprinkle 0..2 fireballs on occupied cells
    var occ = []; L.forEachCell(b, function (r, c, v) { if (v !== null) occ.push([r, c]); });
    RNG.shuffle(occ, rng);
    var fn = RNG.randInt(rng, 3);
    for (var f = 0; f < fn && f < occ.length; f++) L.setFire(b, occ[f][0], occ[f][1], true);
    if (L.countFire(b) > 0) withFire++;
    var qlen = 2 + RNG.randInt(rng, 4);
    var q = []; for (var k = 0; k < qlen; k++) q.push(1 + RNG.randInt(rng, colors));

    var res;
    try {
      // self-check ON: an unsound certified win throws here.
      res = S.solve(b, q, { nodeCap: 15000, checkAgainstTruth: true });
    } catch (e) {
      threw++; if (examples.length < 5) examples.push("solve threw (unsound win) on run " + it + ": " + (e && e.message || e));
      continue;
    }
    if (res.overflow) { overflow++; continue; }   // undecided under the node cap
    decided++;
    if (res.win) {
      wins++;
      // INDEPENDENT judge: replay the reported line through applyShot ourselves.
      if (!independentReplay(b, q, res.sequence).cleared) {
        contradictions++;
        if (examples.length < 5) examples.push("run " + it + ": reported win does NOT independently clear");
      }
    }
  }
  var pass = decided > 0 && wins > 0 && withFire > 0 && contradictions === 0 && threw === 0;
  return {
    pass: pass,
    detail: [
      "random boards solved=" + N + " (decided=" + decided + ", overflow/undecided=" + overflow + ", with-fireballs=" + withFire + ")",
      "reported wins=" + wins + "  solver-self-check throws=" + threw + "  INDEPENDENT-replay contradictions=" + contradictions,
      examples.length ? examples.join("\n") : "every reported win across thousands of random fireball boards independently replays to a clear"
    ].join("\n")
  };
});

// ================================================================= verdict ==

var failed = results.filter(function (r) { return !r.pass; });
var totalMs = results.reduce(function (s, r) { return s + r.ms; }, 0);
console.log("");
console.log("==================================================================");
console.log(results.length + " checks, " + failed.length + " failed, total " + totalMs + " ms");
console.log(failed.length === 0 ? "VERDICT: ALL CHECKS GREEN" : "VERDICT: RED — DO NOT SHIP");
console.log("==================================================================");
process.exit(failed.length === 0 ? 0 : 1);
