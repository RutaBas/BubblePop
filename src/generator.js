/*
 * generator.js — generate-and-gate level builder for Bubble-Pop.
 *
 * Pure logic, zero DOM. Node (module.exports) + browser (root.BubbleGenerator).
 *
 * ===========================================================================
 * DIFFICULTY MODEL  (redefined by the design owner, 2026-07)
 * ===========================================================================
 * Difficulty is NO LONGER graded by deduction technique. It is graded by
 * BOARD SIZE + COLOUR VARIETY + SHOT-BUDGET TIGHTNESS:
 *
 *   Fizz (easy)   — FEWEST bubbles (~14), 3 colours, GENEROUS budget.
 *   Froth (medium)— more bubbles (~24),  4 colours, moderate budget.
 *   Foam (hard)   — MOST bubbles (~36),  5 colours, TIGHTEST budget (feels like
 *                   you can't waste a shot).
 *
 * THE SHIPPED GUARANTEE AND THE ACCEPT/REJECT GATE IS COMPLETABILITY WITHIN
 * BUDGET — proven, never assumed:
 *   1. Construct a ceiling-anchored planted board (a known clearing line).
 *   2. Mark K fireballs on solution-popped bubbles and RE-CERTIFY that the
 *      fireball board is still clearable (solver.solve wins) — burns included.
 *   3. minClear = length of that certified clearing line.
 *   4. budget = minClear + SLACK  (slack GENEROUS for Fizz, SMALL for Foam).
 *   5. Final gate: solver.solve() on (board, budget-length queue) must WIN and
 *      solver.replaySequence() must independently REPLAY it to a cleared board
 *      using <= budget shots. Only then is the level shipped.
 *
 * The solver is still the arbiter of truth, but the question it answers is
 * "can this be cleared within the ball budget?", not "which technique tier is
 * this?". classify()/greedy()/the bounded <=1-setup search are RETAINED for
 * informational reporting (self-check prints the technique class) but are NOT
 * part of the gate.
 *
 * ---------------------------------------------------------------------------
 * CONSTRUCTION — REVERSE PLANTING (all three tiers).
 *   Starting from the empty (cleared) board we repeatedly grow a connected
 *   triple of empty cells, colour two of them and leave the third as a legal
 *   landing cell: forward, one shot completes that 3-cluster and pops it.
 *   Row-major growth keeps the mass CEILING-ANCHORED in the top rows; the tall
 *   empty region below is the firing lane. `plants` clusters -> ~2*plants
 *   starting bubbles, so the tier's plant count sets the board size.
 *
 * Opening validity: every triple anchors to row 0 or the existing mass, so the
 * starting mass is fully ceiling-connected. The rare candidate that still
 * leaves a floating group (a reserved gap disconnecting a branch) is rejected.
 */
(function (root, factory) {
  "use strict";
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory(require("./rng.js"), require("./logic.js"), require("./solver.js"));
  } else {
    root.BubbleGenerator = factory(root.BubbleRng, root.BubbleLogic, root.BubbleSolver);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (rng, logic, solver) {
  "use strict";

  // Per-tier config. Sizes scale UP and IN ORDER (Fizz < Froth < Foam); colours
  // are 3/4/5; `slack` is the ball budget added on top of the certified minimum
  // clear length (generous for Fizz, small for Foam).
  //
  // H is deliberately tall: the planted mass occupies the top few rows
  // (~ceil((2*plants + plants) / W) rows including the reserved landing gaps),
  // and the rows below form the firing lane so the shooter sits near the bottom
  // of the screen. Legal landing cells are frontier-based, so the empty lane
  // does NOT add search branching.
  var TIERS = {
    easy:   { name: "Fizz",  W: 8,  H: 11, colors: 3, plants: 8,  minPlants: 6,  slack: 5, nodeCap: 300000, fireK: 1, fireTries: 16 },
    medium: { name: "Froth", W: 9,  H: 14, colors: 4, plants: 13, minPlants: 10, slack: 3, nodeCap: 350000, fireK: 2, fireTries: 20 },
    hard:   { name: "Foam",  W: 10, H: 17, colors: 5, plants: 19, minPlants: 15, slack: 1, nodeCap: 400000, fireK: 3, fireTries: 28 }
  };

  function configForTier(tier) {
    var cfg = TIERS[tier];
    if (!cfg) throw new Error("Unknown tier: " + tier);
    return cfg;
  }

  function keyOf(r, c) { return r + "," + c; }
  function seqColors(seq) {
    var out = [];
    for (var i = 0; i < seq.length; i++) out.push(seq[i].color);
    return out;
  }

  // ------------------------------------------------ reverse planting (all) --

  // Grow, colour and reserve pop-clusters. Returns { board, sequence } (the
  // forward clearing line) or null if too few clusters could be planted.
  function plantPopBoard(cfg, rand) {
    var board = logic.makeEmptyBoard(cfg.W, cfg.H);
    var reserved = {};
    var shots = [];                 // reverse (last-shot-first) order

    for (var step = 0; step < cfg.plants; step++) {
      if (!plantOneCluster(board, cfg, rand, reserved, shots)) break;
    }
    if (shots.length < cfg.minPlants) return null;

    // Forward clearing line: shots were pushed last-planted-first; reversing
    // gives the order in which they clear on the full starting board (a shot's
    // landing was certified reachable with all EARLIER plants present, so on the
    // full board — and every board thereafter, which only gets emptier — it
    // stays reachable).
    var seq = [];
    for (var i = shots.length - 1; i >= 0; i--) {
      seq.push({ r: shots[i].r, c: shots[i].c, color: shots[i].color, viaBank: false });
    }
    return { board: board, sequence: seq };
  }

  function plantOneCluster(board, cfg, rand, reserved, shots) {
    for (var tryn = 0; tryn < 60; tryn++) {
      // anchors: empty, non-reserved cells touching the ceiling or the mass.
      var anchors = [];
      for (var r = 0; r < board.H; r++) {
        var w = logic.rowWidth(board, r);
        for (var c = 0; c < w; c++) {
          if (board.rows[r][c] !== null || reserved[keyOf(r, c)]) continue;
          var ok = (r === 0);
          if (!ok) {
            var nb = logic.neighbors(board, r, c);
            for (var n = 0; n < nb.length; n++) {
              if (board.rows[nb[n][0]][nb[n][1]] !== null) { ok = true; break; }
            }
          }
          if (ok) anchors.push([r, c]);
        }
      }
      if (!anchors.length) return false;

      var a = anchors[rng.randInt(rand, anchors.length)];
      // grow connected empty non-reserved triple
      var P = [a];
      var inP = {}; inP[keyOf(a[0], a[1])] = 1;
      while (P.length < 3) {
        var front = [];
        for (var p = 0; p < P.length; p++) {
          var pn = logic.neighbors(board, P[p][0], P[p][1]);
          for (var j = 0; j < pn.length; j++) {
            var k = keyOf(pn[j][0], pn[j][1]);
            if (board.rows[pn[j][0]][pn[j][1]] === null && !reserved[k] && !inP[k]) {
              front.push(pn[j]);
            }
          }
        }
        if (!front.length) break;
        var pick = front[rng.randInt(rand, front.length)];
        P.push(pick); inP[keyOf(pick[0], pick[1])] = 1;
      }
      if (P.length < 3) continue;

      // Colour choice: FORBID any colour already occupying a cell adjacent to the
      // triple. This keeps every planted cluster colour-isolated, so completing
      // it pops EXACTLY its own 3 cells — it can never merge into a neighbouring
      // same-colour cluster and steal cells a later shot needs. That is what
      // makes the planted forward line clear deterministically (no solve
      // fallback) AND keeps the solver's pop-first search marching straight to a
      // win instead of exploding. Combined with the ceiling-anchoring invariant
      // (each cluster hangs from earlier clusters, which are still present when it
      // pops in reverse-plant order) no premature floating drop can break the
      // line either.
      var adjColors = {};
      for (var pc = 0; pc < P.length; pc++) {
        var pnb = logic.neighbors(board, P[pc][0], P[pc][1]);
        for (var pj = 0; pj < pnb.length; pj++) {
          var cv = board.rows[pnb[pj][0]][pnb[pj][1]];
          if (cv !== null) adjColors[cv] = 1;
        }
      }
      var choices = [];
      for (var cc = 1; cc <= cfg.colors; cc++) if (!adjColors[cc]) choices.push(cc);
      if (!choices.length) continue;                 // crowded frontier -> regrow
      var color = choices[rng.randInt(rand, choices.length)];
      var order = P.slice(); rng.shuffle(order, rand);
      for (var oi = 0; oi < order.length; oi++) {
        var land = order[oi];
        for (var g = 0; g < P.length; g++) {
          if (P[g] !== land) board.rows[P[g][0]][P[g][1]] = color;
        }
        // The landing must be shootable, AND both freshly-coloured cells must be
        // ceiling-anchored on the partial board. Since planting only ADDS
        // bubbles, a cell anchored when placed stays anchored on the final
        // starting board — so this check prevents starting-board floaters at the
        // source (instead of discarding the whole candidate afterwards).
        if (logic.directReachable(board, land[0], land[1]) &&
            coloredCellsAnchored(board, P, land)) {
          reserved[keyOf(land[0], land[1])] = 1;
          shots.push({ r: land[0], c: land[1], color: color });
          return true;
        }
        for (var g2 = 0; g2 < P.length; g2++) {      // revert
          if (P[g2] !== land) board.rows[P[g2][0]][P[g2][1]] = null;
        }
      }
    }
    return false;
  }

  // Are the two coloured cells of triple P (all but `land`) ceiling-anchored on
  // the current partial board?
  function coloredCellsAnchored(board, P, land) {
    var anchored = logic.ceilingAnchored(board);
    for (var i = 0; i < P.length; i++) {
      if (P[i] === land) continue;
      if (!anchored[keyOf(P[i][0], P[i][1])]) return false;
    }
    return true;
  }

  // ----------------------------------------------- fireball placement (all) --

  // The ORIGINAL board bubbles that the base clearing line actually pops (colour
  // match). Only these are valid fireball hosts: a fireball placed here is
  // genuinely reached and burned by a real clearing line. Replays the base
  // (fireball-free) sequence through the real rule and unions poppedCells that
  // were occupied on the starting board.
  function originalPoppedCells(board, queue, sequence) {
    var start = {};
    logic.forEachCell(board, function (r, c, v) { if (v !== null) start[keyOf(r, c)] = 1; });
    var b = logic.cloneBoard(board);
    var seen = {}, out = [];
    for (var i = 0; i < sequence.length; i++) {
      var shot = sequence[i];
      var res = logic.applyShot(b, { r: shot.r, c: shot.c }, queue[i]);
      for (var p = 0; p < res.poppedCells.length; p++) {
        var pc = res.poppedCells[p], k = keyOf(pc.r, pc.c);
        if (start[k] && !seen[k]) { seen[k] = 1; out.push({ r: pc.r, c: pc.c }); }
      }
      b = res.board;
    }
    return out;
  }

  // Mark K of the base line's solution-popped bubbles as fireballs and
  // RE-CERTIFY completability WITH the burns, drawing the full ship `queue`
  // (budget-length): the fireball board must still be clearable by the solver
  // and that fresh winning line must replay to a clear within budget.
  //
  // Fireballs only ever REMOVE more bubbles (a burn can only shorten a clearing
  // line, never lengthen it), so completability is preserved; the re-solve
  // proves it rather than assuming it. Fireballs sit on the SPARSEST rows first
  // so a burn disturbs the planned line as little as possible.
  // Returns { board, sequence, fireCells } or null.
  function addFireballs(board, baseSeq, queue, cfg, rand) {
    var K = cfg.fireK || 0;

    if (K <= 0) {
      var fb0 = logic.cloneBoard(board);
      var res0 = solver.solve(fb0, queue, { nodeCap: cfg.nodeCap });
      if (!res0.win) return null;
      if (!solver.replaySequence(fb0, queue, res0.sequence).cleared) return null;
      return { board: fb0, sequence: res0.sequence, fireCells: [] };
    }

    var cands = originalPoppedCells(board, queue, baseSeq);
    if (cands.length < K) return null;

    // Row-burn size of each candidate on the base board (occupied cells in its
    // row). Trying the lowest-burn K first disturbs the planned line least.
    var rowOcc = {};
    logic.forEachCell(board, function (r, c, v) {
      if (v !== null) rowOcc[r] = (rowOcc[r] || 0) + 1;
    });
    var ordered = cands.slice().sort(function (a, b) {
      return (rowOcc[a.r] || 0) - (rowOcc[b.r] || 0);
    });

    var tries = cfg.fireTries || 12;
    for (var t = 0; t < tries; t++) {
      var pick;
      if (t === 0) {
        pick = ordered.slice(0, K);            // lowest-burn K first
      } else if (t <= 3) {
        pick = ordered.slice(t, t + K);        // next-sparsest windows
        if (pick.length < K) pick = ordered.slice(0, K);
      } else {
        var pool = cands.slice();
        rng.shuffle(pool, rand);
        pick = pool.slice(0, K);
      }

      var fb = logic.cloneBoard(board);
      for (var i = 0; i < pick.length; i++) logic.setFire(fb, pick[i].r, pick[i].c, true);

      // Re-certify: the burns may reshape the board, so SOLVE it fresh rather
      // than trusting the planted line.
      var res = solver.solve(fb, queue, { nodeCap: cfg.nodeCap });
      if (!res.win) continue;
      var rep = solver.replaySequence(fb, queue, res.sequence);
      if (!rep.cleared) continue;

      return { board: fb, sequence: res.sequence, fireCells: pick.slice(0, K) };
    }
    return null;
  }

  // The base (fireball-free) minimum clear line, used to size the budget. Fast
  // path: the planted forward line usually clears directly. If early floating
  // drops break the exact-landing replay, fall back to a fresh solve (same plant
  // colours, in order) — drops only ever help, so a clearing line still exists.
  function baseClearLine(board, baseSeq, cfg) {
    var colors = seqColors(baseSeq);
    if (solver.replaySequence(board, colors, baseSeq).cleared) return baseSeq;
    var res = solver.solve(board, colors, { nodeCap: cfg.nodeCap });
    return res.win ? res.sequence : null;
  }

  // ---------------------------------------------------------- gate driver --

  var MAX_ATTEMPTS = 4000;

  // generate(tier, seed): first seeded candidate that is CERTIFIED completable
  // within a budget = minClear + tier slack. Deterministic for (tier, seed):
  // attempt k uses seed "bubble-<tier>-<seed>-attempt-<k>".
  function generate(tier, seed, opts) {
    opts = opts || {};
    var cfg = configForTier(tier);
    var maxAttempts = opts.maxAttempts || MAX_ATTEMPTS;
    var counts = { buildFail: 0, floaters: 0, unsolvable: 0, fireFail: 0, certFail: 0 };

    for (var k = 0; k < maxAttempts; k++) {
      var rand = rng.makeRng("bubble-" + tier + "-" + seed + "-attempt-" + k);

      var cand = plantPopBoard(cfg, rand);
      if (!cand) { counts.buildFail++; continue; }

      // A valid bubble-shooter board is fully ceiling-connected: reject the rare
      // planted candidate that still leaves a floating (mid-air) group.
      if (logic.floatingCells(cand.board).length > 0) { counts.floaters++; continue; }

      // Base (fireball-free) minimum clear line -> sizes the budget.
      var baseSeq = baseClearLine(cand.board, cand.sequence, cfg);
      if (!baseSeq) { counts.unsolvable++; continue; }

      // Budget is anchored to NORMAL play (no fireball reliance): the number of
      // shots needed to clear WITHOUT the burns, plus tier slack. This keeps the
      // budget scaling with board size (tight for Foam) instead of collapsing to
      // the handful of shots a lucky fireball chain would need. Fireballs then
      // sit on the board as a skill bonus that can only make the clear EASIER,
      // so completability within this budget is guaranteed and re-proven below.
      var baseMinClear = baseSeq.length;
      var budget = baseMinClear + cfg.slack;

      // Ship queue: the base line's colours, padded with random colours to the
      // ball budget. The clearing colour prefix is untouched, so a <=budget
      // clearing line always exists; padding is pure slack the player may waste
      // (generous for Fizz, one ball for Foam).
      var queue = seqColors(baseSeq);
      while (queue.length < budget) queue.push(1 + rng.randInt(rand, cfg.colors));

      // Mark K solution-popped bubbles as fireballs and RE-CERTIFY completable
      // WITH the burns, against the full budget-length ship queue. Returns a
      // fresh certified clearing line on the fireball board.
      var fired = addFireballs(cand.board, baseSeq, queue, cfg, rand);
      if (!fired) { counts.fireFail++; continue; }

      // FINAL GATE — completability within budget, proven by an INDEPENDENT
      // solve + replay on the exact shipped (board, queue).
      var finalSolve = solver.solve(fired.board, queue, { nodeCap: cfg.nodeCap });
      if (!finalSolve.win) { counts.certFail++; continue; }
      var rep = solver.replaySequence(fired.board, queue, finalSolve.sequence);
      var shotsUsed = rep.shotsUsed || finalSolve.sequence.length;
      if (!rep.cleared || shotsUsed > budget) { counts.certFail++; continue; }

      return {
        tier: tier,
        name: cfg.name,
        seed: seed,
        attempt: k,
        config: { W: cfg.W, H: cfg.H, colors: cfg.colors, budget: queue.length },
        board: fired.board,
        queue: queue,
        sequence: finalSolve.sequence,
        fireCells: fired.fireCells,
        stats: {
          attempts: k + 1,
          bubbles: logic.countBubbles(fired.board),
          fireballs: fired.fireCells.length,
          baseMinClear: baseMinClear,
          minClear: shotsUsed,
          slack: cfg.slack,
          budget: queue.length,
          shotsUsed: shotsUsed,
          seqLength: finalSolve.sequence.length,
          rejects: counts
        }
      };
    }
    throw new Error("generate(" + tier + "," + seed + "): exhausted " +
      maxAttempts + " attempts. rejects=" + JSON.stringify(counts));
  }

  // generateSet(tier, count, startSeed): `count` distinct levels for a tier.
  function generateSet(tier, count, startSeed) {
    startSeed = startSeed || 1;
    var out = [];
    for (var i = 0; i < count; i++) out.push(generate(tier, startSeed + i));
    return out;
  }

  var api = {
    TIERS: TIERS,
    configForTier: configForTier,
    plantPopBoard: plantPopBoard,
    originalPoppedCells: originalPoppedCells,
    addFireballs: addFireballs,
    generate: generate,
    generateSet: generateSet
  };

  // ------------------------------------------------------ self-check main --
  // `node src/generator.js` — one level per tier: bubbles, budget, colours,
  // fireball count, certified min-clear length (and the informational technique
  // class from the retained classify()).
  if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
    var tiers = ["easy", "medium", "hard"];
    console.log("Bubble-Pop generator self-check  (completability-gated)\n" + Array(56).join("="));
    for (var ti = 0; ti < tiers.length; ti++) {
      var tier = tiers[ti];
      var cfg = configForTier(tier);
      var t0 = Date.now();
      try {
        var lvl = generate(tier, 42);
        // independent replay of the shipped line (never trust the solver alone).
        var rep = solver.replaySequence(lvl.board, lvl.queue, lvl.sequence);
        var cls = solver.classify(lvl.board, lvl.queue, { nodeCap: cfg.nodeCap });
        console.log(
          "\n[" + lvl.name.toUpperCase() + " / " + tier + "] " +
          lvl.config.W + "x" + lvl.config.H +
          "  colours=" + lvl.config.colors +
          "  bubbles=" + lvl.stats.bubbles);
        console.log("  budget          : " + lvl.config.budget +
                    " balls  (normal-play minClear=" + lvl.stats.baseMinClear +
                    " + slack=" + lvl.stats.slack + ")");
        console.log("  fireballs (K)   : " + lvl.stats.fireballs +
                    " at " + JSON.stringify((lvl.fireCells || []).map(function (p) { return p.r + "," + p.c; })));
        console.log("  certified clear : " + lvl.stats.seqLength +
                    " shots (fireball-assisted) -> replay cleared=" + rep.cleared +
                    " in " + (rep.shotsUsed || "?") + " (<= budget=" + (rep.shotsUsed <= lvl.config.budget) + ")");
        console.log("  technique class : " + cls + "   (informational only, NOT gated)");
        console.log("  found on attempt: " + lvl.attempt +
                    "   rejects: " + JSON.stringify(lvl.stats.rejects));
        console.log("  queue           : [" + lvl.queue.join(",") + "]");
        console.log("  elapsed         : " + (Date.now() - t0) + "ms");
      } catch (e) {
        console.log("\n[" + tier.toUpperCase() + "] FAILED: " + e.message +
                    "  (" + (Date.now() - t0) + "ms)");
      }
    }
  }

  return api;
});
