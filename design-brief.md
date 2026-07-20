# Bubble-Pop — Design Brief (8 stages)

Round 1 of the design gate. Three directions are worked through stages 1–6 in the
moodboard; stages 7–8 are shared. **Nothing is built until Ruta picks a direction + a
difficulty ladder and signs off.** Round 2 (design-screens.html + design-sound.html) then
applies the chosen look before any UI.

---

## Stage 1 — Concept anchor (everything follows from this)
Three candidate anchors, each steering away from the generic glossy-blue bubble look and
toward a **muted** palette:

- **A · Fizz** — *"Bubble-Pop feels like blowing soap bubbles in soft morning light."*
  Airy, warm, weightless. Dawn pastels.
- **B · Sea Glass** — *"Bubble-Pop feels like turning frosted sea glass over in a tide pool."*
  Weathered, calm, matte. Coastal muted tones.
- **C · Lantern** — *"Bubble-Pop feels like clay beads by candlelight."*
  Cozy, tactile, dim. Warm marbles glowing on a dark table.

> **Recommendation: B · Sea Glass.** It's the most distinctive (frosted, matte bubbles — not
> the glossy default everyone ships), reads as calm rather than childish, and its muted
> coastal palette is exactly the muted register you prefer. A and C are strong alternates.

## Stage 2 — Color (2–4 roles; muted; text ≥ WCAG AA 4.5:1)
Per direction (dominant / background neutral / accent / secondary), plus the 3–5 bubble
colors used by Easy→Hard. Full hex + roles are shown as swatches in the moodboard.

- **A · Fizz:** bg warm cream `#F4EDE4`, dominant dusty rose `#C98B8F`, accent apricot `#E0996A`,
  text warm charcoal `#463B36`. Bubbles: sage, blush, sky-dust, butter, lavender-grey.
- **B · Sea Glass:** bg sandy fog `#E5E1D6`, dominant muted teal `#5F9088`, accent dusty coral
  `#C67E6C`, text deep slate `#28352F`. Bubbles: jade, foggy blue, sea-foam, amber-glass, rose-glass.
- **C · Lantern:** bg espresso `#221C18` (dark tone, not black), dominant amber `#D49A55`, accent
  terracotta `#C2703D`, text parchment `#ECE2D1`. Bubbles: amber, olive, terracotta, dusty-teal, clay-rose.

All bubble sets are chosen to stay distinguishable when desaturated (colorblind-aware:
hue + a subtle lightness ladder, never hue alone — the shipped UI also adds a tiny per-color
glyph option).

## Stage 3 — Typography (one heading + one body, from Google Fonts; not system default)
- **A · Fizz:** **Fredoka** (rounded, buoyant) + **Nunito Sans** (warm, soft).
- **B · Sea Glass:** **Fraunces** (soft characterful serif — weathered, refined) + **Work Sans** (calm, clean).
- **C · Lantern:** **Baloo 2** (warm, chunky) + **Karla** (grounded, humane).

## Stage 4 — Spacing & depth (fixed scale, ≥44px targets, ONE material)
Scale **4 / 8 / 16 / 24 / 32**. Every bubble and button ≥44px tap target (bubbles render at
~46–52px). One material per direction, applied everywhere with a pressed state:
- **A · Fizz:** *soft glassy* — faint top sheen + soft drop shadow (airy, catches light).
- **B · Sea Glass:** *frosted matte* — no gloss; inset soft-shadow + a hairline rim, like sanded glass.
- **C · Lantern:** *painted clay/paper* — matte fill, warm soft shadow, subtle inner glow (bead by candlelight).

## Stage 5 — Motion language (one personality, consistent easing)
Touchpoints minimum: aim/select, shot travel, bubble land, cluster pop, floating drop,
screen transition, win/lose.
- **A · Fizz:** *floaty* — gentle overshoot, `cubic-bezier(.34,1.56,.64,1)`; pops puff outward.
- **B · Sea Glass:** *smooth* — calm water easing `cubic-bezier(.4,0,.2,1)`; pops dissolve/ripple.
- **C · Lantern:** *snappy-tactile* — quick settle `cubic-bezier(.2,.9,.3,1)`; pops "thock" and drop bounces.

## Stage 6 — Feedback & juice (proportional; celebration reserved for the win)
Feedback map (identical structure across directions; the *flavour* matches the anchor):
- **Correct pop (≥3):** short color-flash on the cluster + small particle puff + one soft tick +
  light haptic (`navigator.vibrate(10)`). Bigger cluster → slightly more particles (proportional).
- **Floating drop (combo):** falling bubbles + a rising pitch per chained drop + medium haptic.
- **Wasted/last shot warning (mistake analog):** brief accent shake on the shot counter, no particles.
- **Level complete (the payoff):** full celebration — particle burst in the palette, board sweep,
  a short win motif (3-note), streak stamp, haptic pattern `[10,40,10]`. Reserved for the win only.
- **Lose (out of shots, bubbles remain):** muted desaturate of the board + one low tone + gentle
  "try again" — never punishing.

Sound is **not** decided here — Round 2 ships `design-sound.html` with 2–3 synthesized sets
(Web Audio, no asset files) for the moments above; Ruta taps to compare and picks one (or "no sound").

## Stage 7 — Screens & layout (Round 2 shows these on real phone frames)
- **Start screen** (all above the fold at ~390px): title + one primary action (Play) + difficulty
  select, on a **unique, anchor-derived background** (NOT a flat fill) — Sea Glass: a soft tide-pool
  gradient with drifting frosted-glass motes; Fizz: pale dawn wash with rising bubbles; Lantern:
  dark table with a warm lantern glow + floating embers.
- **In-game HUD:** board dominant; a slim top bar with shots-remaining + difficulty + undo; the
  shooter + queue preview at the bottom. Chrome recedes.
- **Win screen** (most polish): final stats (shots used vs. par, biggest combo), streak, share
  summary, replay + next.
- **Lose screen** (this game can be lost): bubbles-left, encouragement, retry same level / new level.

## Stage 8 — App-store-level extras
Real app icon + theme/splash color in the manifest (matched to the chosen bg); iOS safe-area
insets (notch/home bar); block pull-to-refresh and text-selection on the board; offline play
(service worker app shell); a small first-launch "how to play" that returning players skip.

---

## Difficulty-name ladders (pick one — names derive from the anchors)
1. **Fizz · Froth · Foam** — light→dense bubbles (airy anchor A).
2. **Ripple · Current · Undertow** — calm→strong water (Sea Glass anchor B).
3. **Spark · Glow · Blaze** — small→big light (Lantern anchor C).

*(Ladders and directions mix freely — e.g. Sea Glass look with the Ripple/Current/Undertow ladder,
which is the pairing I'd recommend.)*

---

## Sign-off checklist (Round 1) — ✅ SIGNED OFF
- [x] **Direction: A · Fizz** — *"soap bubbles in soft morning light."*
- [x] **Ladder: Fizz · Froth · Foam** (easy → medium → hard)
- [x] No color/font tweaks requested.

### Locked design tokens (Fizz)
- **Colors:** bg warm cream `#F4EDE4`, dominant dusty rose `#C98B8F`, accent apricot `#E0996A`,
  text warm charcoal `#463B36`. Bubbles: sage `#A7B58C`, blush `#DCA0A4`, sky-dust `#9DB7C4`,
  butter `#E6C88C`, lavender-grey `#B3A4BD`. (Easy uses first 3, Medium 4, Hard all 5.)
- **Fonts:** Fredoka (heading) + Nunito Sans (body).
- **Material:** soft glassy — faint top sheen + soft drop shadow; pressed = scale .92.
- **Motion:** floaty, `cubic-bezier(.34,1.56,.64,1)`; pops puff outward.
- **Home background (unique, anchor-derived):** pale dawn wash (cream→soft-apricot vertical
  gradient) with slow-rising translucent bubbles + a low sun-glow. NOT a flat fill.
- **Win:** bubbles rise & scatter as pastel confetti + streak stamp + 3-note motif.
- **Lose:** board gently desaturates, one low tone, warm "try again."

→ **Round 2 (next):** `design-screens.html` (home w/ dawn background + win + lose) +
`design-sound.html` (pick a synthesized sound set) → final sign-off → UI.

### Round 2 — sign-off
- [x] **Sound (hybrid):** **pop / combo-drop / win → Set 1 (Soft & Airy)**; **lose → Set 2
  (Bright & Bouncy)**. Ship exactly this mix (Web Audio synthesis, no asset files).
  - Set 1 pop: bandpass noise burst 1100Hz + sine 520→760Hz, 0.12s.
  - Set 1 combo-drop: rising sines 440/560/680Hz stepped 0.07s.
  - Set 1 win: xylophone motif C5·E5·G5·C6 (523/659/784/1047), triangle, 0.12s apart.
  - Set 2 lose (the borrowed one): square 420→300Hz then 300→180Hz — a two-step "aww" fall.
- [x] **Home screen** approved after fix.
- [x] **Win screen** approved — **"Replay" button replaced with "Home"** (Home + Next ▸).
- [x] **Lose screen** approved after fix.

**Screen fix applied (Round 2 feedback):** home/win/lose panels were collapsing to content
height, exposing the black phone body + rising bubbles at the bottom. Fixed — each panel is
now `position:absolute; inset:0` so it fills the frame. Carry this into the real UI: the
`.screen` container must always fill the viewport (`100dvh`, safe-area padded), never
shrink to content.

✅ **DESIGN GATE COMPLETE — cleared to build the UI.**

---

## Power-ups & wall-bounce (feature add — signed off by Ruta)

**Wall-bounce:** already implemented (engine `bankReachable`/`viaBank`, `simulate`
bounces, aim preview draws the bounce). Aim toward a wall to bank into blocked spots.

**Power-up decisions (Ruta's picks):**
- **Fireball = board-mixed special bubble.** A normal-coloured bubble carrying a flame;
  when it POPS (color match or bomb), it **burns across its whole row** (clears every
  bubble in that row). **Modeled in the engine `applyShot`** so the solver re-certifies
  every level is solvable *and still at its tier* WITH the burns → no dead ends, accurate
  hint.
- **Bomb = charge meter.** Fills as bubbles clear (pops + drops / combos). When full, the
  player **taps a spot to blast a radius**, popping bubbles regardless of colour. An
  **optional aid, NOT solver-modeled** — the base level is already certified solvable
  without it, so it can only help (Undo covers a misfire).
- **Scaling: more on harder levels.** Target fireball count Fizz/Froth/Foam = 1/2/3 (final
  counts confirmed by generation feasibility — the solver must still certify the tier WITH
  the burns; solver-smith may adjust). Bomb charges faster on harder tiers.

**Solvability guarantee preserved:** base puzzle stays solver-certified; fireball burns are
re-certified into the tier; bomb is optional. Correctness gate stays valid; verifier adds
checks for burn/blast correctness + purity + "burns re-certify solvable at tier".

### Power-up design sign-off (Round 3) — ✅ SIGNED OFF
- [x] **Fireball marker:** a **🔥 fire emoji inside the bubble** (not the orange-circle
  overlay). The bubble keeps its normal colour + glassy material; the emoji gently pulses
  (`flick` scale animation). Row-burn = fire sweep left→right + sparks, bubbles clear.
- [x] **Bomb:** apricot→rose charge meter (pulses gold when full) + a soft apricot blast
  ring on detonation; radius pop with sparks.
- [x] **Power-up sounds: Set C · Airy & Chime** — windy fire whoosh (filtered noise + 300→520Hz
  triangle), soft ascending chime charge-ready (880/1108/1319Hz), round low boom
  (140Hz noise + 120→60Hz triangle). Web Audio, no files.

✅ **POWER-UP DESIGN SIGNED OFF — cleared to build the feature.**

### Power-up build notes (implemented + verified)
- Fireball: engine-modeled row-burn (verify.js checks 9–17 GREEN, K=1/2/3 per tier). Renders
  as a normal glassy bubble with a pulsing 🔥 emoji. A burn can clear a whole board in one
  shot for a big combo (e.g. ×9) → win.
- **Bomb charge PERSISTS across levels** (design decision — a single ~8-bubble board can't
  reach the threshold before it's cleared, so the meter accumulates over a session and an
  earned bomb carries into the next level). Thresholds (bubbles-to-charge, faster on harder):
  **easy 20 / medium 16 / hard 12** → roughly a bomb every ~2–3 easy levels, ~1 hard level.
  Deploy: tap the bomb button to arm-target, tap the board to blast radius 1.9. pushUndo runs
  before deploy so a bad blast is recoverable.
- Sounds: Set C (Airy & Chime) for fireball / bomb-ready / blast. Wall-bounce: pre-existing.

### Round 4 — bigger boards, size-based difficulty, banking fix (Ruta's follow-up)
- **Difficulty redefined by size + colors + budget** (not technique). All solver-certified
  **completable within budget** (verify.js checks 7 & 18):
  | Tier | Bubbles | Colors | Budget | Fireballs | Slack |
  |------|---------|--------|--------|-----------|-------|
  | Fizz | 16 | 3 | 13 | 1 | 5 (roomy) |
  | Froth | 26 | 4 | 16 | 2 | 3 |
  | Foam | 38 | 5 | 20 | 3 | 1 (tight) |
  More bubbles than before; Fizz < Froth < Foam; Foam biggest + tightest.
- **Banking FIXED** (was a display bug): the aim now draws the player's ACTUAL traced
  trajectory, so aiming at a side wall visibly banks (was collapsed to a straight line
  unless the target was bank-ONLY-reachable, which was rare). Confirmed 23/24 wall-aims
  bank on Fizz, 10/12 on Foam.
- verify.js is now **19 checks** (added completability-non-triviality + a 2000-board
  soundness sweep). Grading checks re-pointed from technique to size/budget/completability.
