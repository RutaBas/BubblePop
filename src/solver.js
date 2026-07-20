/*
 * solver.js — SOUND search solver + difficulty grader for Bubble-Pop.
 *
 * Pure logic, zero DOM. Node (module.exports) + browser (root.BubbleSolver).
 *
 * The state space is deterministic and enumerable: colors are drawn in a FIXED
 * queue order, and every shot is a (legal landing cell, current color) pair
 * applied by the real rule (logic.applyShot). "Sound" here means the solver
 * only ever reports a WIN it can exhibit as a concrete shot sequence, and every
 * reported win is re-verified by replaying it through applyShot (checkAgainst
 * Truth). It never guesses: a claim of "unsolvable" is only made after an
 * EXHAUSTIVE search (no node-cap overflow) finds no clearing sequence.
 *
 * A SETUP shot is a placement that pops nothing (res.popped === 0). A popping
 * shot may also trigger floating DROPS. The ladder is graded by the minimum
 * planning power a clearing plan REQUIRES, measured by how many setup shots it
 * must spend and whether it needs a wall-bounce:
 *
 *   T1 Easy   — greedy() clears it: a myopic player who only ever takes an
 *               immediate >=3 pop (the pop+drop-maximizing shot), no setups,
 *               no banks.
 *   T2 Medium — greedy() FAILS, but a bank-free search using AT MOST ONE setup
 *               shot clears it. I.e. the plan needs exactly one setup (a
 *               non-popping placement) and/or a floating-drop combo / a
 *               specific pop order — the SPEC's "at least one setup OR a
 *               floating-drop combo".
 *   T3 Hard   — that bounded medium search PROVABLY fails (exhausted, no
 *               bank-free <=1-setup clearing exists) yet the full search wins:
 *               the plan needs a wall-bounce OR two-or-more setups — a "bank
 *               shot OR a tight, order-dependent multi-step plan".
 *
 * classify() runs full-solve (unsolvable?) -> greedy (easy?) -> bounded medium
 * search (medium vs hard). Each tier is both necessary (the cheaper technique
 * is PROVED to fail — greedy deterministically, the medium search by exhausting
 * every bank-free <=1-setup plan) and sufficient (the named plan is exhibited
 * and re-certified by replay).
 */
(function (root, factory) {
  "use strict";
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory(require("./logic.js"));
  } else {
    root.BubbleSolver = factory(root.BubbleLogic);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (logic) {
  "use strict";

  var DEFAULT_NODE_CAP = 400000;

  // --------------------------------------------------------------- search --

  // Generic DFS with failure-memoization on (queueIndex | serialized board).
  // Boards may grow (setup shots) but depth is bounded by the queue length, so
  // the reachable state set is finite; memoizing failures keeps it tractable.
  //
  // opts: { allowBank(=true), maxSetups(=Infinity), nodeCap,
  //         checkAgainstTruth(=true) }
  //   allowBank  — may a shot land on a bank-only (viaBank) cell?
  //   maxSetups  — max number of non-popping (setup) shots the plan may use.
  // returns { win, sequence:[{r,c,color,viaBank}]|null, nodes, overflow }.
  //
  // When maxSetups is unbounded (the default), the search ITERATIVELY DEEPENS on
  // the setup budget: it first looks for a clearing line that uses ZERO setup
  // shots, then <=1, <=2, ... up to queue.length (which is equivalent to
  // unlimited, since a plan can't use more setups than it has shots). This is
  // still an EXHAUSTIVE, SOUND search — the final iteration is the full search,
  // so a "no win" verdict is only returned after fully exhausting the space —
  // but it finds the common case (a pop-only clearing line exists) almost
  // instantly instead of drowning in the enormous setup-shot branching factor of
  // a wide board. It is the difference between a Foam board solving in dozens of
  // nodes versus hundreds of thousands.
  function solve(board, queue, opts) {
    opts = opts || {};
    var maxSetups = (opts.maxSetups === undefined) ? Infinity : opts.maxSetups;

    if (maxSetups === Infinity) {
      var totalNodes = 0;
      var cap = queue.length;                 // >cap setups is impossible
      for (var sb = 0; sb <= cap; sb++) {
        var r = solveBounded(board, queue, opts, sb);
        totalNodes += r.nodes;
        if (r.win) {
          return { win: true, sequence: r.sequence, nodes: totalNodes, overflow: false };
        }
        // A capped-out iteration cannot soundly prove "no win at this budget",
        // so we cannot continue to certify absence — report the overflow.
        if (r.overflow) {
          return { win: false, sequence: null, nodes: totalNodes, overflow: true };
        }
      }
      return { win: false, sequence: null, nodes: totalNodes, overflow: false };
    }
    return solveBounded(board, queue, opts, maxSetups);
  }

  // The bounded DFS: find a clearing line using at most `setupBudget` setup shots.
  function solveBounded(board, queue, opts, setupBudget) {
    opts = opts || {};
    var allowBank = opts.allowBank !== false;
    var maxSetups = setupBudget;
    var nodeCap = opts.nodeCap || DEFAULT_NODE_CAP;
    var failed = {};                 // serialized-key -> true (known dead)
    var state = { nodes: 0, overflow: false };
    var boundedSetups = maxSetups !== Infinity;

    function dfs(b, qi, setupsLeft) {
      if (logic.isCleared(b)) return [];
      if (qi >= queue.length) return null;
      if (state.nodes++ >= nodeCap) { state.overflow = true; return null; }

      // Solvability of (board, qi) depends on the remaining setup budget, so it
      // must be part of the failure-memo key when the search is bounded.
      var key = qi + "|" + (boundedSetups ? setupsLeft : "x") + "|" +
                logic.serialize(b);
      if (failed[key]) return null;

      var color = queue[qi];
      var cells = logic.legalLandingCells(b);

      // Evaluate each candidate once; try higher pop+drop first (finds wins
      // fast and yields shorter certified sequences).
      var scored = [];
      for (var i = 0; i < cells.length; i++) {
        if (!allowBank && cells[i].viaBank) continue;
        var res = logic.applyShot(b, cells[i], color);
        var isSetup = res.popped === 0;
        if (isSetup && setupsLeft <= 0) continue;   // over setup budget
        scored.push({
          cell: cells[i],
          res: res,
          isSetup: isSetup,
          // burned cells (fireball row-sweeps) are real removals too, so fold
          // them into the pop+drop heuristic that orders candidates high-first.
          score: res.popped + res.dropped + (res.burned || 0),
          cleared: logic.isCleared(res.board)
        });
      }
      scored.sort(function (a, z) { return z.score - a.score; });

      for (var s = 0; s < scored.length; s++) {
        var it = scored[s];
        var shot = {
          r: it.cell.r, c: it.cell.c, color: color, viaBank: !!it.cell.viaBank
        };
        if (it.cleared) return [shot];
        var sub = dfs(it.res.board, qi + 1, setupsLeft - (it.isSetup ? 1 : 0));
        if (sub) return [shot].concat(sub);
        if (state.overflow) return null;   // unwind fast once capped
      }

      failed[key] = true;
      return null;
    }

    var seq = dfs(board, 0, maxSetups);
    var win = !!seq;

    if (win && opts.checkAgainstTruth !== false) {
      var rep = replaySequence(board, queue, seq);
      if (!rep.cleared) {
        throw new Error("SOLVER UNSOUND: certified sequence does not clear the board");
      }
    }

    return { win: win, sequence: seq, nodes: state.nodes, overflow: state.overflow };
  }

  // ------------------------------------------------------- ground truth --

  // Replay a claimed sequence through the REAL rules, drawing colors in queue
  // order, checking each shot lands on a currently-legal cell (with matching
  // bank flag). Returns { cleared, valid, board, steps }. The solver relies on
  // this to certify every win it reports.
  function replaySequence(board, queue, sequence) {
    var b = logic.cloneBoard(board);
    var steps = [];
    for (var i = 0; i < sequence.length; i++) {
      var shot = sequence[i];
      var color = queue[i];
      if (shot.color !== undefined && shot.color !== color) {
        return { cleared: false, valid: false, board: b, steps: steps,
                 reason: "shot " + i + " color " + shot.color + " != queue " + color };
      }
      var legal = logic.legalLandingCells(b);
      var match = null;
      for (var j = 0; j < legal.length; j++) {
        if (legal[j].r === shot.r && legal[j].c === shot.c) { match = legal[j]; break; }
      }
      if (!match) {
        return { cleared: false, valid: false, board: b, steps: steps,
                 reason: "shot " + i + " lands on illegal cell (" + shot.r + "," + shot.c + ")" };
      }
      if (shot.viaBank !== undefined && !!shot.viaBank !== !!match.viaBank) {
        return { cleared: false, valid: false, board: b, steps: steps,
                 reason: "shot " + i + " bank flag mismatch" };
      }
      var res = logic.applyShot(b, { r: shot.r, c: shot.c }, color);
      b = res.board;
      steps.push({ shot: shot, popped: res.popped, dropped: res.dropped });
      if (logic.isCleared(b)) {
        return { cleared: true, valid: true, board: b, steps: steps,
                 shotsUsed: i + 1 };
      }
    }
    return { cleared: logic.isCleared(b), valid: true, board: b, steps: steps };
  }

  // ------------------------------------------------------------- greedy --

  // A player who ONLY ever takes an immediate >=3 pop, picking the shot that
  // maximizes popped+dropped (ties -> earliest legal cell, row-major). Direct
  // shots only (banks are not "greedy"). Deterministic.
  function greedy(board, queue) {
    var b = logic.cloneBoard(board);
    var seq = [];
    for (var qi = 0; qi < queue.length; qi++) {
      if (logic.isCleared(b)) return { win: true, sequence: seq };
      var color = queue[qi];
      var cells = logic.legalLandingCells(b);
      var best = null;
      for (var i = 0; i < cells.length; i++) {
        if (cells[i].viaBank) continue;
        var res = logic.applyShot(b, cells[i], color);
        if (res.popped >= 3) {
          var score = res.popped + res.dropped + (res.burned || 0);
          if (best === null || score > best.score) {
            best = { cell: cells[i], res: res, score: score };
          }
        }
      }
      if (best === null) return { win: false, sequence: seq };  // stuck
      b = best.res.board;
      seq.push({ r: best.cell.r, c: best.cell.c, color: color, viaBank: false });
      if (logic.isCleared(b)) return { win: true, sequence: seq };
    }
    return { win: logic.isCleared(b), sequence: seq };
  }

  // ------------------------------------------------------------ classify --

  // Returns 'easy' | 'medium' | 'hard' | 'unsolvable'.
  // Throws only if a decisive "no win" search overflowed the node cap (cannot
  // certify soundly). Callers that must not throw can pass a large nodeCap.
  function classify(board, queue, opts) {
    return analyze(board, queue, opts).tier;
  }

  // Detailed classification bundle (used by the generator's gate). Tiers:
  //   unsolvable — full search (banks, unlimited setups) finds no clear.
  //   easy       — greedy() clears it.
  //   medium     — greedy fails; a bank-free, <=1-setup search clears it.
  //   hard       — the bank-free <=1-setup search PROVABLY fails, full wins.
  //   overflow   — a decisive "no win" search hit the node cap (cannot certify).
  function analyze(board, queue, opts) {
    opts = opts || {};
    var nodeCap = opts.nodeCap || DEFAULT_NODE_CAP;

    var full = solve(board, queue, { allowBank: true, nodeCap: nodeCap });
    if (!full.win) {
      return { tier: full.overflow ? "overflow" : "unsolvable", full: full };
    }

    var g = greedy(board, queue);
    if (g.win) {
      return { tier: "easy", full: full, greedy: g, sequence: g.sequence };
    }

    // Medium technique: bank-free, at most one setup shot.
    var med = solve(board, queue,
      { allowBank: false, maxSetups: 1, nodeCap: nodeCap });
    if (med.win) {
      return { tier: "medium", full: full, greedy: g, medium: med,
               sequence: med.sequence };
    }
    // med.win === false. If it overflowed we cannot soundly claim "no <=1-setup
    // bank-free plan", so we cannot certify hard.
    if (med.overflow) {
      return { tier: "overflow", full: full, greedy: g, medium: med };
    }
    return { tier: "hard", full: full, greedy: g, medium: med,
             sequence: full.sequence };
  }

  // ---------------------------------------------------------------- hint --

  // The next shot on a known winning path (banks allowed). null if none.
  function hint(board, queue, opts) {
    var res = solve(board, queue, opts);
    return res.win && res.sequence.length ? res.sequence[0] : null;
  }

  return {
    DEFAULT_NODE_CAP: DEFAULT_NODE_CAP,
    solve: solve,
    replaySequence: replaySequence,
    greedy: greedy,
    classify: classify,
    analyze: analyze,
    hint: hint
  };
});
