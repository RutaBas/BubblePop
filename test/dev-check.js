/*
 * dev-check.js — headless smoke test of the UI-facing glue.
 * Run: node test/dev-check.js
 *
 * NOT the correctness gate (that is the verifier's test/verify.js). This asserts
 * the wiring the UI depends on: a level generates per tier, the shot the UI would
 * commit is always a LEGAL landing cell, applyShot drives every outcome, and the
 * solver-powered hint returns a legal cell. Logic is imported AS-IS.
 */
"use strict";
var logic = require("../src/logic.js");
var solver = require("../src/solver.js");
var gen = require("../src/generator.js");

var tiers = ["easy", "medium", "hard"];
var fails = [];

function legalHas(board, r, c) {
  var legal = logic.legalLandingCells(board);
  for (var i = 0; i < legal.length; i++) if (legal[i].r === r && legal[i].c === c) return legal[i];
  return null;
}

for (var ti = 0; ti < tiers.length; ti++) {
  var tier = tiers[ti];
  for (var seed = 1; seed <= 4; seed++) {
    var tag = tier + "#" + seed;
    try {
      var lvl = gen.generate(tier, seed);

      // 1) shape sanity
      if (!lvl.board || !lvl.queue.length) { fails.push(tag + ":empty"); continue; }
      if (lvl.config.name && TIERname(tier)) {} // no-op, structural

      // 2) par = solver's certified sequence length; sequence replays to a clear
      var rep = solver.replaySequence(lvl.board, lvl.queue, lvl.sequence);
      if (!rep.cleared) { fails.push(tag + ":sequence-not-clear"); }

      // 3) the hint the UI would call returns a LEGAL landing cell whose color is
      //    the current queue head — this is exactly the UI's fire path.
      var board = logic.cloneBoard(lvl.board);
      var qi = 0, guard = 0;
      while (!logic.isCleared(board) && qi < lvl.queue.length && guard++ < 200) {
        var remaining = lvl.queue.slice(qi);
        var shot = solver.hint(board, remaining, { nodeCap: gen.TIERS[tier].nodeCap });
        if (!shot) { fails.push(tag + ":no-hint@" + qi); break; }
        var cell = legalHas(board, shot.r, shot.c);
        if (!cell) { fails.push(tag + ":hint-illegal@" + qi); break; }
        if (!!cell.viaBank !== !!shot.viaBank) { fails.push(tag + ":hint-bank-mismatch@" + qi); break; }
        if (shot.color !== lvl.queue[qi]) { fails.push(tag + ":hint-color@" + qi); break; }
        // 4) outcome is applyShot's — never recomputed in the UI
        var res = logic.applyShot(board, { r: cell.r, c: cell.c }, lvl.queue[qi]);
        board = res.board; qi++;
      }
      if (guard >= 200) fails.push(tag + ":guard");
      if (!logic.isCleared(board) && fails.filter(function (f) { return f.indexOf(tag) === 0; }).length === 0) {
        fails.push(tag + ":hint-line-did-not-clear");
      }
      console.log("[" + tier + " seed " + seed + "] " + lvl.config.W + "x" + lvl.config.H +
        " palette=" + lvl.config.colors + " budget=" + lvl.config.budget +
        " par=" + lvl.sequence.length + "  hint-line cleared=" + logic.isCleared(board));
    } catch (e) {
      fails.push(tag + ":EXC(" + String(e.message).slice(0, 50) + ")");
    }
  }
}

function TIERname(t) { return { easy: "Fizz", medium: "Froth", hard: "Foam" }[t]; }

// --- power-up wiring the UI relies on (logic imported AS-IS) -----------------
// (a) a generated level exposes fireballs matching the tier (easy 1 / medium 2 /
//     hard 3), and isFire agrees with countFire.
// (b) bombBlast on a sample board returns a cleared-SUBSET board: it only removes
//     occupied cells, every remaining cell existed before, and the count drops by
//     exactly popped + dropped.
var FIRE_EXPECT = { easy: 1, medium: 2, hard: 3 };
for (var pt = 0; pt < tiers.length; pt++) {
  var ptier = tiers[pt];
  for (var pseed = 1; pseed <= 3; pseed++) {
    var ptag = "pu:" + ptier + "#" + pseed;
    try {
      var plvl = gen.generate(ptier, pseed);
      var nf = logic.countFire(plvl.board);
      if (nf !== FIRE_EXPECT[ptier]) fails.push(ptag + ":fire-count " + nf + "!=" + FIRE_EXPECT[ptier]);

      // isFire must agree with the fire map on occupied cells
      var isFireCount = 0;
      logic.forEachCell(plvl.board, function (r, c, v) { if (logic.isFire(plvl.board, r, c)) isFireCount++; });
      if (isFireCount !== nf) fails.push(ptag + ":isFire-mismatch " + isFireCount + "!=" + nf);

      // pick the first occupied cell as the blast centre
      var ctr = null;
      logic.forEachCell(plvl.board, function (r, c, v) { if (!ctr && v !== null) ctr = { r: r, c: c }; });
      var before = logic.countBubbles(plvl.board);
      var keyBefore = {};
      logic.forEachCell(plvl.board, function (r, c, v) { if (v !== null) keyBefore[r + "," + c] = 1; });

      var blast = logic.bombBlast(plvl.board, ctr, 1.9);
      if (blast.popped < 1) fails.push(ptag + ":bomb-nopop");
      var after = logic.countBubbles(blast.board);
      if (after !== before - blast.popped - blast.droppedCells.length) {
        fails.push(ptag + ":bomb-count " + after + "!=" + (before - blast.popped - blast.droppedCells.length));
      }
      if (after >= before) fails.push(ptag + ":bomb-not-smaller");
      // resulting board is a strict subset — no cell appears that was not there before
      var subset = true;
      logic.forEachCell(blast.board, function (r, c, v) { if (v !== null && !keyBefore[r + "," + c]) subset = false; });
      if (!subset) fails.push(ptag + ":bomb-not-subset");
      // input board was NOT mutated (purity)
      if (logic.countBubbles(plvl.board) !== before) fails.push(ptag + ":bomb-mutated-input");

      console.log("[" + ptier + " seed " + pseed + "] fireballs=" + nf +
        "  bomb@" + ctr.r + "," + ctr.c + " popped=" + blast.popped +
        " dropped=" + blast.droppedCells.length + " -> " + after + " left");
    } catch (e) {
      fails.push(ptag + ":EXC(" + String(e.message).slice(0, 50) + ")");
    }
  }
}

if (fails.length) {
  console.error("\ndev-check FAILED: " + fails.join(", "));
  process.exit(1);
}
console.log("\ndev-check OK — every tier generates; the hint always returns a legal cell " +
  "(matching color + bank flag); applyShot drives every outcome; the hint line clears the board.");
