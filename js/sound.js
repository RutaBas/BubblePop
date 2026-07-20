/*
 * sound.js — Bubble-Pop audio (Web Audio, synthesized, zero asset files).
 *
 * Ships the approved HYBRID mix (design-brief.md / design-sound.html):
 *   pop (match) · combo-drop · win  -> Set 1 (Soft & Airy)
 *   lose                            -> Set 2 (Bright & Bouncy)
 *
 * The tone()/noise() synth helpers are copied verbatim from design-sound.html.
 * The AudioContext is created lazily and resumed on the first user gesture.
 * Mute is persisted in localStorage; haptics live in the game controller.
 */
(function (root) {
  "use strict";

  var MUTE_KEY = "bp-muted";
  var muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === "1"; } catch (e) {}

  var AC = null;
  function ctx() {
    if (!AC) {
      try { AC = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { return null; }
    }
    if (AC && AC.state === "suspended") AC.resume();
    return AC;
  }

  // --- exact synth helpers from design-sound.html -------------------------
  function tone(freq, start, dur, type, gain, bendTo) {
    var c = ctx(); if (!c) return;
    var o = c.createOscillator(), g = c.createGain();
    o.type = type || "sine";
    o.frequency.setValueAtTime(freq, c.currentTime + start);
    if (bendTo) o.frequency.exponentialRampToValueAtTime(bendTo, c.currentTime + start + dur);
    g.gain.setValueAtTime(0.0001, c.currentTime + start);
    g.gain.exponentialRampToValueAtTime(gain || 0.2, c.currentTime + start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
    o.connect(g).connect(c.destination);
    o.start(c.currentTime + start);
    o.stop(c.currentTime + start + dur + 0.02);
  }
  // tiny filtered-noise burst for a "wet pop" transient. `q` (bandpass Q) is
  // optional and defaults to 3 to preserve the existing pop timbre; the power-up
  // sounds pass a lower Q for a windier/rounder body (per design-powerups.html).
  function noise(start, dur, gain, freq, q) {
    var c = ctx(); if (!c) return;
    var n = c.createBufferSource(), buf = c.createBuffer(1, c.sampleRate * dur, c.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    n.buffer = buf;
    var f = c.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = freq || 900;
    f.Q.value = (q == null) ? 3 : q;
    var g = c.createGain(); g.gain.setValueAtTime(gain || 0.15, c.currentTime + start);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
    n.connect(f).connect(g).connect(c.destination);
    n.start(c.currentTime + start); n.stop(c.currentTime + start + dur);
  }

  var API = {
    // resume/unlock the context on a user gesture
    resume: function () { ctx(); },
    isMuted: function () { return muted; },
    setMuted: function (m) {
      muted = !!m;
      try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) {}
    },
    toggle: function () { API.setMuted(!muted); return muted; },

    // Set 1 pop: bandpass noise burst ~1100Hz + sine 520->760Hz glide, ~0.12s
    pop: function () {
      if (muted) return;
      noise(0, 0.06, 0.12, 1100);
      tone(520, 0, 0.12, "sine", 0.14, 760);
    },

    // Set 1 combo-drop: rising sines stepped ~0.07s; base pitch rises per
    // chained drop (n = which drop in the chain, 0-based).
    drop: function (n) {
      if (muted) return;
      var base = 440 + (n || 0) * 45;
      [0, 1, 2].forEach(function (i) { tone(base + i * 120, i * 0.07, 0.16, "sine", 0.13); });
    },

    // Set 1 win: xylophone motif C5 E5 G5 C6 (triangle), ~0.12s apart
    win: function () {
      if (muted) return;
      [523, 659, 784, 1047].forEach(function (f, i) { tone(f, i * 0.12, 0.5, "triangle", 0.13); });
    },

    // Set 2 lose: square 420->300Hz then 300->180Hz, a two-step falling "aww"
    lose: function () {
      if (muted) return;
      tone(420, 0, 0.18, "square", 0.12, 300);
      tone(300, 0.16, 0.4, "square", 0.12, 180);
    },

    // ---- Power-up set: Set C · Airy & Chime (exact synth from design-powerups.html PU[3]) ----

    // fireball row-burn: windy filtered noise + a low triangle glide 300->520Hz
    fireball: function () {
      if (muted) return;
      noise(0, 0.6, 0.1, 600, 0.6);
      tone(300, 0, 0.55, "triangle", 0.08, 520);
    },

    // bomb charged: a soft ascending chime 880 / 1108 / 1319 Hz
    bombReady: function () {
      if (muted) return;
      [880, 1108, 1319].forEach(function (f, i) { tone(f, i * 0.07, 0.4, "sine", 0.09); });
    },

    // bomb detonation: a round low boom — 140Hz noise body + 120->60Hz triangle
    bombBlast: function () {
      if (muted) return;
      noise(0, 0.34, 0.16, 140, 0.5);
      tone(120, 0, 0.55, "triangle", 0.18, 60);
    }
  };

  root.BubbleSound = API;
})(typeof window !== "undefined" ? window : this);
