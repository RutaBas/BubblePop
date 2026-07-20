/*
 * Bubble-Pop — UI / DOM controller (Fizz).
 *
 * ALL game rules live in the verified engine (src/logic.js, solver.js,
 * generator.js, rng.js) and are consumed through the window.Bubble* globals.
 * This file holds ZERO rules: every pop/drop/win is computed by the engine.
 *   - a shot ALWAYS lands on a cell from logic.legalLandingCells(board)
 *   - the outcome is ALWAYS logic.applyShot(board, cell, color)
 *   - the hint is ALWAYS solver.hint(board, remainingQueue)
 * Design + sounds follow the signed-off brief (design-brief.md /
 * design-screens.html / design-sound.html).
 */
(function () {
  "use strict";

  var L = window.BubbleLogic;
  var SOLVER = window.BubbleSolver;
  var GEN = window.BubbleGenerator;
  var SND = window.BubbleSound;

  var APP_VERSION = "v1";
  var VS = L.VSPACING;
  var BLOCK_R2 = L.BLOCK_R * L.BLOCK_R;

  // bubble palette, 1-indexed to match engine color ids
  var BUB = [null, "#A7B58C", "#DCA0A4", "#9DB7C4", "#E6C88C", "#B3A4BD"];

  // tier -> Fizz ladder display
  var TIER = {
    easy:   { name: "Fizz",  dc: "#A7B58C" },
    medium: { name: "Froth", dc: "#DCA0A4" },
    hard:   { name: "Foam",  dc: "#B3A4BD" }
  };

  function $(id) { return document.getElementById(id); }

  // ------------------------------------------------------------- storage --
  function lsGet(k, fb) {
    try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; }
    catch (e) { return fb; }
  }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  var settings = Object.assign({ haptics: true }, lsGet("bp-settings", {}));
  var stats = lsGet("bp-stats", {});
  var seeds = lsGet("bp-seeds", {});

  function tierStats(t) {
    if (!stats[t]) stats[t] = { played: 0, won: 0, streak: 0, best: 0 };
    return stats[t];
  }
  function nextSeed(t) {
    var s = (seeds[t] || 0) + 1; seeds[t] = s; lsSet("bp-seeds", seeds); return s;
  }
  function buzz(p) {
    if (settings.haptics && navigator.vibrate) { try { navigator.vibrate(p); } catch (e) {} }
  }

  // ------------------------------------------------------------- state --
  var G = {
    screen: "home",
    level: null,        // {tier,name,seed,config,board,queue,par}
    tier: null,
    queue: [],
    par: 0,
    initialBoard: null, // clone of the level's opening board (for retry)
    board: null,        // current board
    qi: 0,              // shots used / queue index
    shotsUsed: 0,
    bestCombo: 0,
    undo: [],
    legalCells: [],
    occ: [],            // occupied cell centers cache
    geom: { u: 20, ox: 0, oy: 0 },
    els: {},            // "r,c" -> bubble element
    aiming: false,
    committed: null,    // {r,c,viaBank}
    animating: false,
    won: false,
    lost: false,
    charge: 0,           // bubbles cleared toward the current bomb (capped at threshold)
    bombArmed: false,    // a bomb is stored and ready to deploy
    bombMode: false      // "tap a spot to blast" deploy mode is active
  };

  // bomb charge: bubbles-to-charge per tier (charges FASTER on harder tiers)
  var CHARGE_NEED = { easy: 20, medium: 16, hard: 12 };
  var BLAST_RADIUS = 1.9;   // unit-space radius (~cell-widths); ~7-9 bubble pop
  function chargeNeed() { return CHARGE_NEED[G.tier] || 16; }

  // ----------------------------------------------------------- geometry --
  function cloneBoard(b) { return L.cloneBoard(b); }

  function computeGeom() {
    var pf = $("playfield");
    var W = G.board.W, H = G.board.H;
    var fw = pf.clientWidth, fh = pf.clientHeight;
    var padX = Math.max(8, fw * 0.02), padTop = 20, padBot = 8;
    // horizontal: W units span the board; vertical: from y=-0.5 to shooter + radius
    var uw = (fw - 2 * padX) / W;
    var totalUnitsH = H * VS + 1.0; // top edge (-0.5) .. shooter (H*VS) + radius
    var uh = (fh - padTop - padBot) / totalUnitsH;
    var u = Math.min(uw, uh);
    var ox = fw / 2 - ((W - 1) / 2) * u;          // center of range = (W-1)/2
    // Anchor the bubble mass to the CEILING (top of the playfield) — it's a bubble
    // shooter, so the bubbles must hang from the top, not float in the middle. Any
    // spare vertical height becomes the firing lane below the mass.
    var topGap = padTop;
    var oy = topGap + 0.5 * u;                      // top bubble edge (y=-0.5) -> topGap
    G.geom = { u: u, ox: ox, oy: oy };
  }
  function unitToPx(x, y) { return { x: G.geom.ox + x * G.geom.u, y: G.geom.oy + y * G.geom.u }; }
  function pxToUnit(px, py) { return { x: (px - G.geom.ox) / G.geom.u, y: (py - G.geom.oy) / G.geom.u }; }
  function shooterU() { return L.shooterPos(G.board); }

  // ------------------------------------------------------- bubble render --
  function bubbleStyle(el, hex) {
    el.style.background = "radial-gradient(circle at 34% 30%, rgba(255,255,255,.82), " + hex + " 58%)";
  }
  function makeBubble(hex, fire) {
    var el = document.createElement("div");
    el.className = fire ? "bubble fireball" : "bubble";
    bubbleStyle(el, hex);
    return el;
  }
  function positionBubble(el, r, c) {
    var ctr = L.cellCenter(G.board, r, c);
    var p = unitToPx(ctr.x, ctr.y);
    var u = G.geom.u;
    el.style.width = el.style.height = u + "px";
    el.style.left = (p.x - u / 2) + "px";
    el.style.top = (p.y - u / 2) + "px";
  }
  function buildBubbles() {
    var host = $("bubbles");
    host.innerHTML = "";
    G.els = {};
    for (var r = 0; r < G.board.H; r++) {
      var row = G.board.rows[r];
      for (var c = 0; c < row.length; c++) {
        if (row[c] === null) continue;
        var el = makeBubble(BUB[row[c]], L.isFire(G.board, r, c));
        positionBubble(el, r, c);
        host.appendChild(el);
        G.els[r + "," + c] = el;
      }
    }
  }
  function addBubbleEl(r, c, color) {
    var el = makeBubble(BUB[color], L.isFire(G.board, r, c));
    positionBubble(el, r, c);
    $("bubbles").appendChild(el);
    G.els[r + "," + c] = el;
    return el;
  }
  function relayoutBubbles() {
    for (var k in G.els) {
      var p = k.split(","); positionBubble(G.els[k], +p[0], +p[1]);
    }
    renderCannon();
    if (!$("hintline").hidden && G.committed) drawPreview(G.committed);
  }

  // ------------------------------------------------------- occ / legal --
  function refreshOcc() {
    G.occ = [];
    for (var r = 0; r < G.board.H; r++) {
      var row = G.board.rows[r];
      for (var c = 0; c < row.length; c++) {
        if (row[c] !== null) { var ctr = L.cellCenter(G.board, r, c); G.occ.push({ r: r, c: c, x: ctr.x, y: ctr.y }); }
      }
    }
    G.legalCells = L.legalLandingCells(G.board);
  }

  // read-only replica of the engine's centre-ray clearance test (used ONLY to
  // pick the correct wall for drawing a bank trajectory; rules stay in engine)
  function segPointDist2(ax, ay, bx, by, px, py) {
    var dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    var t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    var ex = px - (ax + t * dx), ey = py - (ay + t * dy);
    return ex * ex + ey * ey;
  }
  function segClear(ax, ay, bx, by, skipR, skipC) {
    for (var i = 0; i < G.occ.length; i++) {
      var o = G.occ[i];
      if (o.r === skipR && o.c === skipC) continue;
      if (segPointDist2(ax, ay, bx, by, o.x, o.y) < BLOCK_R2 - 1e-9) return false;
    }
    return true;
  }

  // ------------------------------------------------------- aiming / sim --
  // Trace the shot's centre from the shooter along `dir` (one wall bounce max),
  // returning the stop point. Only used to choose which LEGAL cell the player is
  // pointing at; the committed cell is snapped to legalLandingCells afterwards.
  function simulate(dir) {
    var S = shooterU();
    var W = G.board.W;
    var pos = { x: S.x, y: S.y };
    var d = { x: dir.x, y: dir.y };
    var step = 0.05, bounces = 0, bounce = null;
    for (var iter = 0; iter < 6000; iter++) {
      pos.x += d.x * step; pos.y += d.y * step;
      if (pos.x <= -0.5) {
        if (bounces >= 1) { pos.x = -0.5; break; }
        pos.x = -0.5; d.x = -d.x; bounces++; bounce = { x: -0.5, y: pos.y };
      } else if (pos.x >= W - 0.5) {
        if (bounces >= 1) { pos.x = W - 0.5; break; }
        pos.x = W - 0.5; d.x = -d.x; bounces++; bounce = { x: W - 0.5, y: pos.y };
      }
      if (pos.y <= 0) { pos.y = 0; break; }
      for (var i = 0; i < G.occ.length; i++) {
        var o = G.occ[i], ex = pos.x - o.x, ey = pos.y - o.y;
        if (ex * ex + ey * ey < 1.0) { iter = 6000; break; }
      }
      if (pos.y > S.y + 0.5) break;
    }
    // Return the stop point AND the wall-bounce point (if the shot banked), so the
    // preview + travel draw the player's ACTUAL trajectory — a banked aim shows the
    // bounce even when the landing cell also happens to be directly reachable.
    return { stop: { x: pos.x, y: pos.y }, bounce: bounce };
  }
  function nearestLegal(pt) {
    var best = null, bd = Infinity;
    for (var i = 0; i < G.legalCells.length; i++) {
      var cell = G.legalCells[i], ctr = L.cellCenter(G.board, cell.r, cell.c);
      var dx = ctr.x - pt.x, dy = ctr.y - pt.y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = cell; }
    }
    return best;
  }
  // bounce point for a viaBank cell, mirroring the engine's bankReachable
  function bouncePoint(cell) {
    var S = shooterU(), T = L.cellCenter(G.board, cell.r, cell.c);
    var walls = [-0.5, G.board.W - 0.5];
    for (var w = 0; w < walls.length; w++) {
      var wall = walls[w], mx = 2 * wall - T.x, my = T.y, denom = mx - S.x;
      if (Math.abs(denom) < 1e-9) continue;
      var k = (wall - S.x) / denom;
      if (k <= 1e-9 || k >= 1 - 1e-9) continue;
      var by = S.y + k * (my - S.y);
      if (by < -1e-9 || by > S.y + 1e-9) continue;
      if (segClear(S.x, S.y, wall, by, cell.r, cell.c) && segClear(wall, by, T.x, T.y, cell.r, cell.c)) {
        return { x: wall, y: by };
      }
    }
    return null;
  }
  function pathToCell(cell) {
    var S = shooterU(), T = L.cellCenter(G.board, cell.r, cell.c);
    if (cell.viaBank) {
      var b = bouncePoint(cell);
      if (b) return [S, b, T];
    }
    return [S, T];
  }

  function aimFromEvent(e) {
    var rect = $("playfield").getBoundingClientRect();
    var u = pxToUnit(e.clientX - rect.left, e.clientY - rect.top);
    var S = shooterU();
    var dx = u.x - S.x, dy = u.y - S.y;
    if (dy > -0.05) dy = -0.05;                 // must travel upward
    var len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  }
  function updateAim(e) {
    if (!G.board || G.animating) return;
    var dir = aimFromEvent(e);
    var sim = simulate(dir);
    var cell = nearestLegal(sim.stop);
    if (!cell) { clearAim(); return; }
    G.committed = cell;
    G.aimBounce = sim.bounce;    // the player's actual wall-bounce (or null)
    drawPreview(cell);
  }
  // The path the shot actually follows for the CURRENT commit: the player's traced
  // bounce if they banked, else the canonical path (which still banks viaBank-only
  // cells, e.g. a hint target).
  function committedPath(cell) {
    if (G.aimBounce) return [shooterU(), G.aimBounce, L.cellCenter(G.board, cell.r, cell.c)];
    return pathToCell(cell);
  }
  function drawPreview(cell) {
    var svg = $("aim");
    var pts = committedPath(cell).map(function (p) { return unitToPx(p.x, p.y); });
    var color = BUB[G.queue[G.qi]] || "#463B36";
    var d = "M " + pts[0].x + " " + pts[0].y;
    for (var i = 1; i < pts.length; i++) d += " L " + pts[i].x + " " + pts[i].y;
    var target = pts[pts.length - 1], u = G.geom.u;
    svg.innerHTML =
      '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="3" ' +
      'stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="2 9" opacity="0.9"/>' +
      '<circle cx="' + target.x + '" cy="' + target.y + '" r="' + (u / 2) + '" fill="none" ' +
      'stroke="' + color + '" stroke-width="2.5" opacity="0.95"/>';
    svg.classList.add("show");
  }
  function clearAim() {
    $("aim").classList.remove("show");
    $("aim").innerHTML = "";
    G.committed = null;
    G.aimBounce = null;
  }

  // ---------------------------------------------------------- cannon/queue --
  function renderCannon() {
    var cannon = $("cannon"), base = $("cannon-base"), count = $("cannon-count");
    if (!G.board || G.qi >= G.queue.length || G.won || G.lost) {
      cannon.style.display = base.style.display = count.style.display = "none"; return;
    }
    cannon.style.display = base.style.display = count.style.display = "block";
    var S = shooterU(), p = unitToPx(S.x, S.y), u = G.geom.u;
    cannon.style.width = cannon.style.height = u + "px";
    cannon.style.left = (p.x - u / 2) + "px";
    cannon.style.top = (p.y - u / 2) + "px";
    bubbleStyle(cannon, BUB[G.queue[G.qi]]);
    // launcher pedestal, tucked behind the lower half of the ball and peeking out below
    var bw = u * 1.5, bh = u * 1.15;
    base.style.width = bw + "px"; base.style.height = bh + "px";
    base.style.left = (p.x - bw / 2) + "px";
    base.style.top = (p.y - u * 0.05) + "px";
    // remaining balls, shown on the visible lower part of the pedestal
    count.textContent = String(G.queue.length - G.qi);
    var cw = u * 1.1;
    count.style.width = cw + "px";
    count.style.height = (u * 0.5) + "px";
    count.style.left = (p.x - cw / 2) + "px";
    count.style.top = (p.y + u * 0.52) + "px";
    count.style.fontSize = (u * 0.4) + "px";
  }
  function renderQueue() {
    var q = $("queue");
    q.innerHTML = "";
    var shown = 0;
    for (var i = G.qi + 1; i < G.queue.length && shown < 3; i++, shown++) {
      var d = document.createElement("i");
      d.style.background = "radial-gradient(circle at 34% 30%, rgba(255,255,255,.8), " + BUB[G.queue[i]] + " 60%)";
      q.appendChild(d);
    }
    if (shown === 0) {
      var span = document.createElement("span");
      span.className = "qempty"; span.textContent = "last shot";
      q.appendChild(span);
    }
  }
  function updateHUD() {
    $("shots").textContent = Math.max(0, G.queue.length - G.qi);
    $("diffpill").textContent = TIER[G.tier].name;
    $("btn-undo").disabled = G.undo.length === 0 || G.animating;
    $("btn-mute").innerHTML = SND.isMuted() ? "&#128263;" : "&#128266;";
    updateMeter();
  }

  // --------------------------------------------------------- bomb / meter --
  function updateMeter() {
    var need = chargeNeed();
    var pct = Math.min(100, Math.round((G.charge / need) * 100));
    $("meterFill").style.width = pct + "%";
    $("meter").classList.toggle("full", G.bombArmed);
    var btn = $("btn-bomb");
    btn.disabled = !G.bombArmed || G.animating || G.won || G.lost;
    btn.classList.toggle("deploying", G.bombMode);
  }

  // Add cleared bubbles toward the bomb; arm + chime once it fills. One bomb is
  // stored at a time (charge is held at the threshold until it is deployed).
  function addCharge(n) {
    if (!n || G.bombArmed) return;
    G.charge = Math.min(chargeNeed(), G.charge + n);
    if (G.charge >= chargeNeed()) {
      G.bombArmed = true;
      SND.bombReady(); buzz(18);
    }
    updateMeter();
  }

  function setBombMode(on) {
    G.bombMode = on && G.bombArmed && !G.animating && !G.won && !G.lost;
    var line = $("hintline");
    if (G.bombMode) {
      clearAim(); clearHint();
      line.hidden = false;
      line.innerHTML = "&#128163; <b>Bomb armed</b> &mdash; tap a spot to blast a radius.";
    } else if (line.innerHTML.indexOf("Bomb armed") !== -1) {
      clearHint();
    }
    updateMeter();
  }

  function toggleBombMode() {
    if (!G.bombArmed || G.animating || G.won || G.lost) return;
    setBombMode(!G.bombMode);
  }

  // Deploy the stored bomb at the board point (playfield-local px). pushUndo runs
  // BEFORE the blast so undo restores the pre-bomb board AND the pre-bomb charge.
  function deployBombAt(localX, localY) {
    if (!G.bombArmed || G.animating || G.won || G.lost) return;
    var pt = pxToUnit(localX, localY);
    // snap to the nearest occupied cell centre
    var best = null, bd = Infinity;
    for (var i = 0; i < G.occ.length; i++) {
      var o = G.occ[i], dx = o.x - pt.x, dy = o.y - pt.y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = o; }
    }
    if (!best) { setBombMode(false); return; }

    pushUndo();
    G.bombMode = false; G.bombArmed = false; G.charge = 0;
    clearHint();
    G.animating = true;
    updateHUD();

    SND.bombBlast(); buzz([10, 50, 20]);
    spawnBlastRing(best.r, best.c);

    var res = L.bombBlast(G.board, { r: best.r, c: best.c }, BLAST_RADIUS);
    animatePops(res.poppedCells, function () {
      if (res.dropped > 0) animateDrops(res.droppedCells, function () { finishBomb(res); });
      else finishBomb(res);
    });
  }

  function spawnBlastRing(r, c) {
    if (prefersReduced()) return;
    var ctr = L.cellCenter(G.board, r, c), p = unitToPx(ctr.x, ctr.y);
    var u = G.geom.u, size = u * BLAST_RADIUS * 2;
    var bl = document.createElement("div");
    bl.className = "blast";
    bl.style.width = bl.style.height = size + "px";
    bl.style.left = (p.x - size / 2) + "px";
    bl.style.top = (p.y - size / 2) + "px";
    $("fx").appendChild(bl);
    setTimeout(function () { if (bl.parentNode) bl.parentNode.removeChild(bl); }, 520);
  }

  function finishBomb(res) {
    G.board = res.board;
    refreshOcc();
    reconcile();
    G.animating = false;
    addCharge(res.popped + res.dropped);   // cleared bubbles refill toward the next bomb
    updateHUD();
    if (L.isCleared(G.board)) { saveGame(true); doWin(); return; }
    // a bomb never consumes a queued shot; if the queue is already spent the
    // player was already on the lose screen, so we only refresh play state here.
    renderCannon(); renderQueue();
    saveGame();
  }

  // --------------------------------------------------------------- fire --
  function pushUndo() {
    G.undo.push({
      board: cloneBoard(G.board), qi: G.qi, shotsUsed: G.shotsUsed,
      bestCombo: G.bestCombo, charge: G.charge, bombArmed: G.bombArmed
    });
  }
  function fire() {
    if (G.animating || !G.committed || G.won || G.lost) return;
    var cell = G.committed, color = G.queue[G.qi];
    var path = committedPath(cell);   // capture the banked path BEFORE clearAim resets it
    clearAim(); clearHint();
    G.animating = true;
    pushUndo();
    updateHUD();
    animateTravel(path, color, function () { resolveShot(cell, color); });
  }

  function animateTravel(pathU, color, done) {
    var fx = $("fx");
    var pts = pathU.map(function (p) { return unitToPx(p.x, p.y); });
    var u = G.geom.u;
    var ball = makeBubble(BUB[color]);
    ball.className = "bubble travelling";
    bubbleStyle(ball, BUB[color]);
    ball.style.width = ball.style.height = u + "px";
    fx.appendChild(ball);
    // segment lengths
    var segLen = [], total = 0;
    for (var i = 1; i < pts.length; i++) {
      var l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      segLen.push(l); total += l;
    }
    var reduce = prefersReduced();
    var dur = reduce ? 0 : Math.min(680, Math.max(170, total / 1.7));
    var t0 = null;
    function place(px, py) { ball.style.left = (px - u / 2) + "px"; ball.style.top = (py - u / 2) + "px"; }
    place(pts[0].x, pts[0].y);
    if (dur === 0) { finish(); return; }
    function frame(ts) {
      if (t0 === null) t0 = ts;
      var f = Math.min(1, (ts - t0) / dur);
      var want = f * total, acc = 0, seg = 0;
      while (seg < segLen.length && acc + segLen[seg] < want) { acc += segLen[seg]; seg++; }
      if (seg >= segLen.length) { place(pts[pts.length - 1].x, pts[pts.length - 1].y); }
      else {
        var lf = segLen[seg] ? (want - acc) / segLen[seg] : 1;
        var a = pts[seg], b = pts[seg + 1];
        place(a.x + (b.x - a.x) * lf, a.y + (b.y - a.y) * lf);
      }
      if (f < 1) requestAnimationFrame(frame); else finish();
    }
    function finish() { fx.removeChild(ball); done(); }
    requestAnimationFrame(frame);
  }

  function resolveShot(cell, color) {
    var res = L.applyShot(G.board, cell, color);
    addBubbleEl(cell.r, cell.c, color);
    G.qi++; G.shotsUsed++;
    var combo = res.popped + res.dropped + (res.burned || 0);
    if (combo > G.bestCombo) G.bestCombo = combo;

    if (res.popped > 0) {
      SND.pop(); buzz(10);
      // sequence: pop cluster -> fire sweep (burnedCells) -> drops -> finishShot
      animatePops(res.poppedCells, function () {
        animateBurn(res.burnedCells || [], function () {
          if (res.dropped > 0) animateDrops(res.droppedCells, function () { finishShot(res); });
          else finishShot(res);
        });
      });
    } else {
      // setup shot — a gentle settle, no pop
      var el = G.els[cell.r + "," + cell.c];
      if (el) { el.classList.remove("land"); void el.offsetWidth; el.classList.add("land"); }
      buzz(6);
      setTimeout(function () { finishShot(res); }, prefersReduced() ? 0 : 130);
    }
  }

  function animatePops(cells, done) {
    var reduce = prefersReduced();
    cells.forEach(function (cc) {
      var el = G.els[cc.r + "," + cc.c];
      if (!el) return;
      spawnSparkles(cc.r, cc.c);
      if (reduce) { removeEl(cc.r, cc.c); }
      else { el.classList.add("pop"); }
    });
    if (reduce) { done(); return; }
    setTimeout(function () {
      cells.forEach(function (cc) { removeEl(cc.r, cc.c); });
      done();
    }, 320);
  }

  function animateDrops(cells, done) {
    var reduce = prefersReduced();
    // rising-pitch combo: one drop tone per connected falling group
    var groups = countGroups(cells);
    for (var g = 0; g < Math.min(groups, 5); g++) {
      (function (i) { setTimeout(function () { SND.drop(i); }, i * 85); })(g);
    }
    buzz([10, 30, 10]);
    if (reduce) { cells.forEach(function (cc) { removeEl(cc.r, cc.c); }); done(); return; }
    cells.forEach(function (cc, idx) {
      var el = G.els[cc.r + "," + cc.c];
      if (!el) return;
      el.style.animationDelay = (idx % 6) * 18 + "ms";
      el.classList.add("drop");
    });
    setTimeout(function () {
      cells.forEach(function (cc) { removeEl(cc.r, cc.c); });
      done();
    }, 560);
  }

  function countGroups(cells) {
    var set = {}; cells.forEach(function (cc) { set[cc.r + "," + cc.c] = 1; });
    var seen = {}, groups = 0;
    cells.forEach(function (cc) {
      var key = cc.r + "," + cc.c;
      if (seen[key]) return;
      groups++;
      var stack = [cc];
      seen[key] = 1;
      while (stack.length) {
        var cur = stack.pop();
        var nb = L.neighbors(G.board, cur.r, cur.c);
        for (var i = 0; i < nb.length; i++) {
          var nk = nb[i][0] + "," + nb[i][1];
          if (set[nk] && !seen[nk]) { seen[nk] = 1; stack.push({ r: nb[i][0], c: nb[i][1] }); }
        }
      }
    });
    return groups;
  }

  function spawnSparkles(r, c, colors) {
    if (prefersReduced()) return;
    var ctr = L.cellCenter(G.board, r, c), p = unitToPx(ctr.x, ctr.y);
    var fx = $("fx"), n = 6;
    for (var i = 0; i < n; i++) {
      var s = document.createElement("div");
      s.className = "sparkle";
      var ang = (Math.PI * 2 * i) / n + Math.random() * 0.6;
      var dist = G.geom.u * (0.5 + Math.random() * 0.5);
      s.style.left = p.x + "px"; s.style.top = p.y + "px";
      s.style.background = colors
        ? colors[(Math.random() * colors.length) | 0]
        : (BUB[G.board.rows[r] && G.board.rows[r][c] ? G.board.rows[r][c] : 1] || "#fff");
      fx.appendChild(s);
      (function (el, dx, dy) {
        requestAnimationFrame(function () {
          el.style.transform = "translate(" + dx + "px," + dy + "px) scale(0.2)";
          el.style.opacity = "0";
        });
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 480);
      })(s, Math.cos(ang) * dist, Math.sin(ang) * dist);
    }
  }

  function removeEl(r, c) {
    var k = r + "," + c, el = G.els[k];
    if (el && el.parentNode) el.parentNode.removeChild(el);
    delete G.els[k];
  }

  var FIRE_COLS = ["#FFE08A", "#E0703A", "#C24E22"];
  function spawnFlame(r, c) {
    var ctr = L.cellCenter(G.board, r, c), p = unitToPx(ctr.x, ctr.y);
    var u = G.geom.u, size = u * 1.6;
    var f = document.createElement("div");
    f.className = "flame";
    f.style.width = f.style.height = size + "px";
    f.style.left = (p.x - size / 2) + "px";
    f.style.top = (p.y - size / 2) + "px";
    $("fx").appendChild(f);
    setTimeout(function () { if (f.parentNode) f.parentNode.removeChild(f); }, 520);
  }

  // Fireball row-burn: a fire sweep left->right across the burned cells (+ sparks),
  // then the cells are removed. Sequenced by the caller: pop -> burn -> drops.
  function animateBurn(cells, done) {
    if (!cells || !cells.length) { done(); return; }
    SND.fireball(); buzz([12, 30, 12]);
    if (prefersReduced()) {
      cells.forEach(function (cc) { removeEl(cc.r, cc.c); });
      done(); return;
    }
    var sorted = cells.slice().sort(function (a, b) { return (a.c - b.c) || (a.r - b.r); });
    var step = Math.max(45, Math.min(90, 480 / sorted.length));
    var last = 0;
    sorted.forEach(function (cc, i) {
      var delay = i * step; last = delay;
      setTimeout(function () {
        spawnFlame(cc.r, cc.c);
        spawnSparkles(cc.r, cc.c, FIRE_COLS);
        removeEl(cc.r, cc.c);
      }, delay);
    });
    setTimeout(done, last + 320);
  }

  function finishShot(res) {
    G.board = res.board;
    refreshOcc();
    reconcile();
    G.animating = false;
    addCharge(res.popped + res.dropped + (res.burned || 0));
    updateHUD();
    if (L.isCleared(G.board)) { saveGame(true); doWin(); return; }
    if (G.qi >= G.queue.length) { saveGame(true); doLose(); return; }
    renderCannon(); renderQueue();
    saveGame();
  }
  // safety net: make DOM match the board exactly
  function reconcile() {
    var want = {};
    for (var r = 0; r < G.board.H; r++) {
      var row = G.board.rows[r];
      for (var c = 0; c < row.length; c++) if (row[c] !== null) want[r + "," + c] = row[c];
    }
    for (var k in G.els) if (!(k in want)) removeEl(k.split(",")[0] | 0, k.split(",")[1] | 0);
    for (var wk in want) {
      if (!G.els[wk]) { var p = wk.split(","); addBubbleEl(+p[0], +p[1], want[wk]); }
    }
  }

  // --------------------------------------------------------------- undo --
  function undo() {
    if (G.animating || !G.undo.length) return;
    var st = G.undo.pop();
    G.board = st.board; G.qi = st.qi; G.shotsUsed = st.shotsUsed; G.bestCombo = st.bestCombo;
    G.charge = st.charge || 0; G.bombArmed = !!st.bombArmed; G.bombMode = false;
    clearAim(); clearHint();
    refreshOcc(); buildBubbles(); renderCannon(); renderQueue(); updateHUD();
    buzz(8); saveGame();
  }

  // --------------------------------------------------------------- hint --
  function hint() {
    if (G.animating || G.won || G.lost) return;
    if (G.bombMode) setBombMode(false);
    clearHint();
    var remaining = G.queue.slice(G.qi);
    var cap = (GEN.TIERS[G.tier] && GEN.TIERS[G.tier].nodeCap) || 250000;
    var shot;
    try { shot = SOLVER.hint(G.board, remaining, { nodeCap: cap }); }
    catch (e) { shot = null; }
    if (!shot) {
      toast("No winning line from here — undo a shot");
      buzz([12, 40, 12]);
      return;
    }
    var cell = { r: shot.r, c: shot.c, viaBank: !!shot.viaBank };
    G.committed = cell;
    G.aimBounce = null;    // hint uses the cell's canonical path (banks viaBank cells)
    drawPreview(cell);
    var el = G.els[cell.r + "," + cell.c];
    var line = $("hintline");
    line.hidden = false;
    line.innerHTML = shot.viaBank
      ? "Bank it off the wall &mdash; aim shown. Release to fire."
      : "Aim shown &mdash; land it there, then release to fire.";
    buzz(10);
  }
  function clearHint() { $("hintline").hidden = true; }

  // ---------------------------------------------------------- win / lose --
  function doWin() {
    G.won = true;
    clearAim(); renderCannon();
    var s = tierStats(G.tier);
    s.won++; s.streak = (s.streak || 0) + 1;
    var newBest = !s.best || G.shotsUsed < s.best;
    if (newBest) s.best = G.shotsUsed;
    lsSet("bp-stats", stats);
    lsDel("bp-save");

    $("ws-shots").textContent = G.shotsUsed;
    var d = G.par - G.shotsUsed;
    $("ws-par").textContent = d > 0 ? "+" + d : String(d);
    $("ws-par-k").textContent = d > 0 ? "under par" : (d === 0 ? "on par" : "over par");
    $("ws-combo").textContent = "×" + G.bestCombo;
    $("win-streak").innerHTML = "🔥 " + s.streak + " streak" + (newBest ? " · new best" : "");

    SND.win(); buzz([10, 40, 10]);
    show("win");
    launchConfetti();
  }

  function doLose() {
    G.lost = true;
    clearAim(); renderCannon();
    var s = tierStats(G.tier);
    s.streak = 0;
    lsSet("bp-stats", stats);
    lsDel("bp-save");
    $("bubbles").classList.add("desat");
    var left = L.countBubbles(G.board);
    $("lose-left").textContent = left + (left === 1 ? " bubble" : " bubbles");
    renderGhost($("lose-ghost"), G.board);
    SND.lose(); buzz([12, 30, 12]);
    setTimeout(function () { $("bubbles").classList.remove("desat"); show("lose"); }, 620);
  }

  function renderGhost(host, board) {
    host.innerHTML = "";
    var W = board.W, H = board.H;
    var maxW = 150, maxH = 104;
    var u = Math.min(maxW / W, maxH / (H * VS + 1));
    host.style.width = (W * u) + "px";
    host.style.height = ((H * VS + 0.5) * u) + "px";
    for (var r = 0; r < H; r++) {
      var row = board.rows[r];
      for (var c = 0; c < row.length; c++) {
        if (row[c] === null) continue;
        var ctr = L.cellCenter(board, r, c);
        var b = document.createElement("div");
        b.className = "gbub";
        b.style.width = b.style.height = u + "px";
        b.style.left = ((ctr.x + 0.5) * u - u / 2) + "px";
        b.style.top = ((ctr.y + 0.5) * u - u / 2) + "px";
        b.style.background = BUB[row[c]];
        host.appendChild(b);
      }
    }
  }

  // ---------------------------------------------------------- confetti --
  function launchConfetti() {
    var host = $("conf");
    host.innerHTML = "";
    if (prefersReduced()) return;
    var n = 30;
    for (var i = 0; i < n; i++) {
      var c = document.createElement("div");
      c.className = "conf";
      c.style.left = (Math.random() * 100) + "%";
      c.style.top = (-20 - Math.random() * 80) + "px";
      c.style.background = BUB[1 + (i % 5)];
      c.style.animationDuration = (2.4 + Math.random() * 2.4) + "s";
      c.style.animationDelay = (-Math.random() * 2.5) + "s";
      if (i % 2) c.style.borderRadius = "50%";
      host.appendChild(c);
    }
  }

  // ---------------------------------------------------------- share --
  function share() {
    var d = G.par - G.shotsUsed;
    var text = "Bubble-Pop · " + TIER[G.tier].name + " · " + G.shotsUsed +
      " shots · ×" + G.bestCombo + " combo";
    function ok() { toast("Copied to clipboard"); }
    function fallback() {
      try {
        var ta = document.createElement("textarea"); ta.value = text;
        ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select(); document.execCommand("copy");
        document.body.removeChild(ta); ok();
      } catch (e) { toast("Copy failed"); }
    }
    if (navigator.share) navigator.share({ text: text }).catch(function () {});
    else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fallback);
    else fallback();
  }

  // ----------------------------------------------- level load / lifecycle --
  function applyRuntime(rt) {
    G.level = rt.level;
    G.tier = rt.level.tier;
    G.queue = rt.level.queue;
    G.par = rt.level.par;
    G.initialBoard = rt.initialBoard;
    G.board = rt.board;
    G.qi = rt.qi;
    G.shotsUsed = rt.shotsUsed;
    G.bestCombo = rt.bestCombo;
    G.undo = rt.undo || [];
    G.charge = rt.charge || 0;
    G.bombArmed = !!rt.bombArmed;
    G.bombMode = false;
    G.won = false; G.lost = false; G.animating = false; G.committed = null;
    $("bubbles").classList.remove("desat");
    clearHint(); clearAim();
    show("game");           // make the screen visible FIRST so playfield has size
    computeGeom();
    refreshOcc();
    buildBubbles();
    renderCannon(); renderQueue(); updateHUD();
    saveGame();
    // catch any late layout settling (web-font load, mobile toolbar) so the
    // absolutely-positioned bubbles stay pinned to their cells.
    requestAnimationFrame(function () {
      if (G.screen === "game" && G.board) { computeGeom(); relayoutBubbles(); }
    });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        if (G.screen === "game" && G.board) { computeGeom(); relayoutBubbles(); }
      });
    }
  }

  function startFresh(level) {
    // Bomb charge PERSISTS across levels: a single board (~8 bubbles) can't reach
    // the threshold before it's cleared, so the meter accumulates over a session
    // and an earned bomb carries into the next level. Fresh per-board state resets.
    applyRuntime({
      level: level,
      initialBoard: cloneBoard(level.board),
      board: cloneBoard(level.board),
      qi: 0, shotsUsed: 0, bestCombo: 0, undo: [],
      charge: G.charge || 0, bombArmed: !!G.bombArmed
    });
  }

  function newGame(tier) {
    showLoading(true);
    lsSet("bp-lasttier", tier);
    var seed = nextSeed(tier);
    requestLevel(tier, seed).then(function (level) {
      var s = tierStats(tier); s.played = (s.played || 0) + 1; lsSet("bp-stats", stats);
      showLoading(false);
      startFresh(level);
    }).catch(function () {
      showLoading(false);
      toast("Could not build a level — try again");
    });
  }

  function retrySame() {
    if (!G.level) return;
    var s = tierStats(G.tier); s.played = (s.played || 0) + 1; lsSet("bp-stats", stats);
    startFresh(G.level);
  }

  function continueGame() {
    var sv = lsGet("bp-save", null);
    if (!sv) return;
    var undo = (sv.undo || []).map(function (u) {
      return {
        board: u.board, qi: u.qi, shotsUsed: u.shotsUsed, bestCombo: u.bestCombo,
        charge: u.charge || 0, bombArmed: !!u.bombArmed
      };
    });
    applyRuntime({
      level: { tier: sv.tier, name: sv.name, seed: sv.seed, config: sv.config, board: sv.initialBoard, queue: sv.queue, par: sv.par },
      initialBoard: sv.initialBoard,
      board: sv.board,
      qi: sv.qi, shotsUsed: sv.shotsUsed, bestCombo: sv.bestCombo,
      undo: undo, charge: sv.charge, bombArmed: sv.bombArmed
    });
  }

  function saveGame(gameOver) {
    if (gameOver) { lsDel("bp-save"); return; }
    if (!G.board || G.won || G.lost) return;
    lsSet("bp-save", {
      tier: G.tier, name: TIER[G.tier].name, seed: G.level.seed, config: G.level.config,
      queue: G.queue, par: G.par, initialBoard: G.initialBoard, board: G.board,
      qi: G.qi, shotsUsed: G.shotsUsed, bestCombo: G.bestCombo,
      charge: G.charge, bombArmed: G.bombArmed,
      undo: G.undo, savedAt: Date.now()
    });
  }

  // ---------------------------------------------------- level worker --
  // Generation runs off-thread when a Worker is available (keeps the UI smooth).
  // On file:// or where workers are blocked, we transparently fall back to the
  // main thread — including the async load-failure case (onerror), so the
  // loading spinner never hangs.
  var worker = null, jobs = {}, jobId = 0;
  function mainThreadGen(tier, seed) {
    return new Promise(function (resolve, reject) {
      setTimeout(function () {                 // let the loading overlay paint first
        try {
          var lvl = GEN.generate(tier, seed);
          resolve({ tier: lvl.tier, name: lvl.name, seed: lvl.seed, config: lvl.config, board: lvl.board, queue: lvl.queue, par: lvl.sequence.length });
        } catch (e) { reject(e); }
      }, 20);
    });
  }
  function fallbackAllJobs() {
    var pending = jobs; jobs = {};
    Object.keys(pending).forEach(function (id) {
      var job = pending[id];
      mainThreadGen(job.tier, job.seed).then(job.resolve, job.reject);
    });
  }
  function getWorker() {
    if (worker === null) {
      try {
        worker = new Worker("js/gen-worker.js");
        worker.onmessage = function (e) {
          var d = e.data, job = jobs[d.id]; if (!job) return; delete jobs[d.id];
          if (d.type === "level") job.resolve(d.level); else job.reject(new Error(d.message || "gen failed"));
        };
        worker.onerror = function () { worker = false; fallbackAllJobs(); };
      } catch (e) { worker = false; }
    }
    return worker;
  }
  function requestLevel(tier, seed) {
    var w = getWorker();
    if (!w) return mainThreadGen(tier, seed);
    return new Promise(function (resolve, reject) {
      var id = ++jobId; jobs[id] = { resolve: resolve, reject: reject, tier: tier, seed: seed };
      try { w.postMessage({ type: "generate", tier: tier, seed: seed, id: id }); }
      catch (e) { delete jobs[id]; mainThreadGen(tier, seed).then(resolve, reject); }
    });
  }

  // ---------------------------------------------------------- screens --
  function show(name) {
    G.screen = name;
    ["home", "game", "win", "lose"].forEach(function (s) {
      $("screen-" + s).classList.toggle("active", s === name);
    });
    if (name === "home") renderHome();
    if (name !== "win") $("conf").innerHTML = "";
  }
  function showLoading(on) { $("loading").hidden = !on; }

  function renderHome() {
    var sv = lsGet("bp-save", null);
    var cont = $("btn-continue");
    if (sv && !L.isCleared(sv.board)) {
      cont.hidden = false;
      var rem = sv.queue.length - sv.qi;
      $("cont-info").textContent = (TIER[sv.tier] ? TIER[sv.tier].name : sv.tier) + " · " + rem + " shots left";
    } else cont.hidden = true;

    var lastTier = lsGet("bp-lasttier", null);
    var foot = "";
    if (lastTier && stats[lastTier]) {
      var st = stats[lastTier];
      foot = "last · " + TIER[lastTier].name + (st.streak ? " · streak " + st.streak + " 🔥" : "");
    }
    $("home-foot").textContent = foot;
  }

  function prefersReduced() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches;
  }

  function toast(msg, ms) {
    var el = $("toast"); el.textContent = msg; el.classList.add("show");
    if (toast._t) clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, ms || 1600);
  }

  // ---------------------------------------------------------- dawn bg --
  function buildDawn() {
    var host = $("rising");
    if (host.childElementCount) return;
    for (var i = 0; i < 18; i++) {
      var b = document.createElement("div");
      b.className = "rb";
      var s = 16 + Math.random() * 40;
      b.style.width = b.style.height = s + "px";
      b.style.left = (Math.random() * 100) + "%";
      var col = BUB[1 + (i % 5)];
      b.style.background = "radial-gradient(circle at 34% 30%, rgba(255,255,255,.9) 0%, " + col + " 46%, " + col + " 100%)";
      b.style.animationDuration = (7 + Math.random() * 8) + "s";
      b.style.animationDelay = (-Math.random() * 10) + "s";
      host.appendChild(b);
    }
  }

  // ------------------------------------------------------------- init --
  function bindInput() {
    var pf = $("playfield");
    var down = false;
    pf.addEventListener("pointerdown", function (e) {
      SND.resume(); getWorker();
      if (G.animating || G.won || G.lost) return;
      if (G.bombMode) {
        var rect = pf.getBoundingClientRect();
        deployBombAt(e.clientX - rect.left, e.clientY - rect.top);
        e.preventDefault();
        return;
      }
      if (G.qi >= G.queue.length) return;
      down = true;
      try { pf.setPointerCapture(e.pointerId); } catch (x) {}
      updateAim(e);
      e.preventDefault();
    });
    pf.addEventListener("pointermove", function (e) {
      if (!down) return;
      updateAim(e); e.preventDefault();
    });
    function end(e) {
      if (!down) return;
      down = false;
      fire();
      e.preventDefault();
    }
    pf.addEventListener("pointerup", end);
    pf.addEventListener("pointercancel", function () { down = false; clearAim(); });
  }

  function init() {
    buildDawn();
    show("home");

    document.querySelectorAll(".diff").forEach(function (btn) {
      btn.addEventListener("click", function () { SND.resume(); newGame(btn.dataset.tier); });
    });
    $("btn-continue").addEventListener("click", function () { SND.resume(); continueGame(); });

    $("btn-back").addEventListener("click", function () { G.bombMode = false; saveGame(); show("home"); });
    $("btn-undo").addEventListener("click", undo);
    $("btn-hint").addEventListener("click", hint);
    $("btn-bomb").addEventListener("click", function () { SND.resume(); toggleBombMode(); });
    $("btn-mute").addEventListener("click", function () {
      SND.toggle(); updateHUD();
      if (!SND.isMuted()) SND.pop();
    });

    bindInput();

    // win screen
    $("btn-win-home").addEventListener("click", function () { show("home"); });
    $("btn-win-next").addEventListener("click", function () { newGame(G.tier); });
    $("btn-share").addEventListener("click", share);

    // lose screen
    $("btn-lose-new").addEventListener("click", function () { newGame(G.tier); });
    $("btn-lose-retry").addEventListener("click", retrySame);

    // how to play — opened from the home-screen link (NOT auto-shown on launch)
    $("btn-howto").addEventListener("click", function () { $("howto").hidden = false; });
    $("howto-close").addEventListener("click", function () { $("howto").hidden = true; lsSet("bp-seen", 1); });

    window.addEventListener("resize", function () {
      if (G.board && (G.screen === "game")) { computeGeom(); relayoutBubbles(); renderQueue(); }
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden && G.screen === "game" && !G.won && !G.lost) saveGame();
    });
    window.addEventListener("pagehide", function () {
      if (G.screen === "game" && !G.won && !G.lost) saveGame();
    });
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
