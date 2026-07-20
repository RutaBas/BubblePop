# Bubble-Pop — Spec (intake)

A **solver-gated bubble-pop puzzle**, not an arcade aim game. Every level is a fixed
starting board plus a fixed queue of shots; the player wins by clearing all bubbles.
A real solver proves each generated level is clearable at its target difficulty before
it ships. This keeps the game inside Ruta's puzzle-game playbook (correctness proven by
code that runs, not eyeballed).

## Board & pieces
- **Grid:** hex/offset rows, ceiling-anchored. Portrait-friendly width. The initial
  mass sits in the top rows; the board is tall (Easy 7×13, Medium 8×15, Hard 9×17) so
  the empty rows below form the firing lane and the shooter sits near the bottom.
- **Colors:** small palette (Easy 3, Medium 4, Hard 5). Color count is a difficulty lever.
- **Shooter:** bottom center. The **queue** of upcoming bubble colors is fixed and shown.
- **Shot budget:** number of bubbles in the queue. A tight budget is a difficulty lever.

## Rules (the logic the solver reasons over)
1. **Land:** a shot bubble snaps into a legal empty cell — one that is adjacent to the
   existing bubble mass (or ceiling) AND reachable from the shooter by a straight path
   or a single wall bounce (bank shot).
2. **Match:** flood-fill the same-color cluster including the landed bubble. If the
   cluster size ≥ 3, the whole cluster **pops** (clears).
3. **Drop:** after a pop, any bubble group no longer connected to the ceiling is
   **floating** and falls (clears too). Chain drops count as combos.
4. **Win:** board fully cleared. **Lose:** queue exhausted with bubbles remaining.

## Difficulty graded by the technique the solver needs (not by feel)
- **Tier 1 — Easy:** a **greedy** strategy clears it — every shot that matters makes an
  immediate ≥3 match; no setup, no banks. 3 colors, roomy budget.
- **Tier 2 — Medium:** greedy fails — clearing **requires** at least one *setup shot*
  (place a non-popping bubble to enable a later match) OR a *floating-drop combo* (a pop
  disconnects and drops a group). 4 colors, moderate budget.
- **Tier 3 — Hard:** requires a **bank shot** (wall bounce reaches an otherwise-blocked
  cell) OR a tight, order-dependent multi-step plan. 5 colors, lean budget.

The solver classifies a level by the *minimum technique* required to clear it, and the
generator only keeps a level whose class matches the requested tier.

## Features
Undo, shot counter + shots-remaining, queue preview, auto-save (localStorage),
solver-powered **hint** (next winning shot), per-difficulty stats + streak, share summary,
win screen + lose screen. PWA / Add to Home Screen.

## Correctness gate (before any UI)
`test/verify.js` asserts, against ground truth on random boards:
- match flood-fill and floating-drop are correct;
- solver soundness (a certified clearing sequence really clears the board when replayed);
- the difficulty class is *necessary* (a greedy player fails a Tier-2/3 level) and
  *sufficient* (the certified technique does clear it);
- generator output matches requested tier 100% of a sample.

## Design gate (before any UI) — signed off by Ruta
`design-brief.md` (8 stages) + `design-moodboard.html` (directions) →
`design-screens.html` (home w/ unique background + win + lose) + `design-sound.html`.
