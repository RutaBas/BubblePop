/*
 * gen-worker.js — off-main-thread level generation.
 *
 * Level generation runs the solver's exhaustive search per candidate and can
 * take up to ~1s for Froth/Foam. Running it in a worker keeps the floaty UI
 * responsive. The verified engine is imported AS-IS (no logic reimplemented).
 */
"use strict";

importScripts("../src/rng.js", "../src/logic.js", "../src/solver.js", "../src/generator.js");

self.onmessage = function (e) {
  var d = e.data || {};
  if (d.type !== "generate") return;
  try {
    var lvl = self.BubbleGenerator.generate(d.tier, d.seed);
    self.postMessage({
      type: "level",
      id: d.id,
      level: {
        tier: lvl.tier,
        name: lvl.name,
        seed: lvl.seed,
        config: lvl.config,
        board: lvl.board,
        queue: lvl.queue,
        par: lvl.sequence.length
      }
    });
  } catch (err) {
    self.postMessage({ type: "error", id: d.id, message: String((err && err.message) || err) });
  }
};
