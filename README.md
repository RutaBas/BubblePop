# Bubble-Pop

A tap-first, installable **bubble-pop puzzle** — not an arcade aim game. Every
level is a fixed board of colored bubbles plus a **fixed queue of shots**, and you
win by clearing the whole board before the queue runs out. Vanilla HTML/CSS/JS, no
backend, offline-capable PWA. Design direction: **Fizz** — *"soap bubbles in soft
morning light"* (muted dawn pastels, frosted-glassy bubbles, a rising-bubble home
background).

## What it is

Unlike an endless bubble shooter, this is a **solvable puzzle**: the starting board
and the exact sequence of bubbles you'll fire are both fixed and known. There is
always at least one way to clear the board — proven by a real solver before the
level ever ships (see *How it works*).

- **Match:** land a bubble so **3 or more** of the same color are connected, and the
  whole cluster **pops**.
- **Drop:** any bubbles cut off from the ceiling then **fall** — chain these for combos.
- **Win:** clear every bubble. **Lose:** run out of queued shots with bubbles remaining.

## How to play

1. Pick a difficulty:

   Difficulty scales by **how many bubbles you clear, how many colors, and how tight
   the shot budget is** — every level is solver-certified **completable within its budget**.

   | Rung | Bubbles | Colors | Shots (budget) | Fireballs | Slack |
   |------|---------|--------|----------------|-----------|-------|
   | **Fizz**  | 16 | 3 | 13 | 1 | roomy |
   | **Froth** | 26 | 4 | 16 | 2 | moderate |
   | **Foam**  | 38 | 5 | 20 | 3 | tight (can't waste shots) |

   The mass hangs from the ceiling in the top rows; the tall board below it is the
   firing lane, so the shooter sits near the bottom of the screen. Aim toward a side
   wall to **bank** a shot off it into spots that are awkward to reach head-on.

2. **Drag from the shooter to aim** — the dotted line shows the full path, wall
   bounces and all — then release to fire. The target ring shows where it will land.
3. **Undo** steps back a shot. **Hint** (☼) shows the aim line for a guaranteed
   winning shot from the current position. **Mute** (🔊) toggles sound.
4. Clear the board to win — shots-vs-par, biggest combo, and a per-difficulty streak
   are saved, and you can copy an emoji-free share summary.

## Project structure

```
bubble-pop/
├── index.html                 # all screens (home / game / win / lose) + overlays
├── css/style.css              # the Fizz look — colors, fonts, glassy material, motion
├── js/
│   ├── game.js                # UI controller (DOM, input, animation) — NO game rules
│   ├── sound.js               # Web Audio synth (no asset files); the picked hybrid set
│   └── gen-worker.js          # off-main-thread level generation
├── src/                       # the verified logic core (pure, no DOM)
│   ├── rng.js                 # seeded PRNG (reproducible levels)
│   ├── logic.js               # hex grid, cluster flood-fill, applyShot, floating-drop
│   ├── solver.js              # sound search solver + difficulty grading + hint
│   └── generator.js           # generate-and-gate: only keeps solver-certified levels
├── test/
│   ├── verify.js              # the correctness gate (7 adversarial checks)
│   ├── dev-check.js           # UI-wiring smoke test (headless)
│   └── static-server.js       # local preview server (not shipped)
├── manifest.webmanifest       # PWA metadata (theme #E0996A, bg #F4EDE4)
├── sw.js                      # service worker — offline app shell
├── icons/                     # app icons (180/192/512) + generator
└── design-brief.md            # the signed-off 8-stage design (kept as documentation)
```

## How it works (the solver idea)

The game's correctness is **measured, not eyeballed** — a real program is the arbiter:

- **`src/logic.js`** is a pure hex-grid engine: 6-neighbor adjacency on a ceiling-
  anchored "brick" offset grid, same-color cluster flood-fill, `applyShot` (place →
  pop cluster of ≥3 → drop bubbles no longer connected to the ceiling), and the set of
  legal landing cells reachable by a straight shot **or a single wall bounce**.
- **`src/solver.js`** searches (with memoization on the serialized board + queue index,
  iterative-deepening on setup budget) for a sequence of shots that clears the board. It
  is sound: it re-plays any winning line through the real engine and never claims a win it
  can't reproduce, and a "no win" verdict comes only after exhausting the space.
- **`src/generator.js`** builds candidate boards sized/coloured per tier and **only keeps
  ones the solver certifies CLEARABLE within the shot budget** (re-verified by independent
  replay) — so every shipped level is completable. Difficulty is the tier's size + colors +
  budget tightness; fireballs are placed on solution-popped bubbles and the board is
  re-certified completable with the burns.
- The UI never re-implements any rule: aiming snaps to a cell from
  `logic.legalLandingCells`, outcomes come from `logic.applyShot`, and the **hint is
  `solver.hint`** — which is why the hint can always show a real winning shot.

## Running the tests

From this folder:

```bash
node test/verify.js      # correctness gate — 19 adversarial checks, must be ALL GREEN
node test/dev-check.js   # UI-wiring smoke test — every tier generates + hint clears it
node src/generator.js    # quick self-check: one level per tier + its size/budget/fireballs
```

`verify.js` checks neighbor geometry, cluster flood-fill, `applyShot` purity +
floating-drop + fireball row-burn (with chaining), `bombBlast`, serialize identity,
solver soundness with fireballs (winning lines replayed independently), the difficulty
model (bubbles/colors/budget scale Fizz→Foam), the **completability gate** (every level
clears within budget, and an over-tight budget provably can't — so the budget genuinely
binds), ceiling-connectivity (no floaters), and fireball counts (1/2/3).

## Local preview

```bash
node test/static-server.js      # serves this folder on http://localhost:5602
```

Open `http://localhost:5602/`. (Opening `index.html` directly over `file://` works too,
but the level generator then runs on the main thread instead of the worker.)

## Deploy & install on iPhone

1. Deploy the `bubble-pop/` folder to any static host (Netlify: drag-and-drop the folder,
   or connect the repo). No build step — it's static files.
2. On the iPhone, open the deployed URL in **Safari**.
3. Tap **Share → Add to Home Screen**. It launches full-screen, works offline, and uses
   the Fizz app icon.
