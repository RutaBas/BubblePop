/*
 * logic.js — Bubble-Pop core engine (pure, headless, zero DOM).
 *
 * Runs under Node (module.exports) and the browser (root.BubbleLogic).
 *
 * ---------------------------------------------------------------------------
 * GRID / OFFSET CONVENTION  (get this right — everything depends on it)
 * ---------------------------------------------------------------------------
 * Ceiling-anchored offset ("brick") hex layout. Row 0 is the ceiling.
 *   - EVEN rows (r % 2 === 0) hold W cells,   columns 0 .. W-1.
 *   - ODD  rows (r % 2 === 1) hold W-1 cells, columns 0 .. W-2, inset by half
 *     a bubble on each side.
 * Geometric cell centre (bubble diameter = 1 unit, vertical pitch = √3/2):
 *   x = (r even ? c : c + 0.5)
 *   y = r * (√3/2)
 * Under this convention the 6 hex neighbours are:
 *   EVEN row (r,c): (r,c-1) (r,c+1) (r-1,c-1) (r-1,c) (r+1,c-1) (r+1,c)
 *   ODD  row (r,c): (r,c-1) (r,c+1) (r-1,c)   (r-1,c+1) (r+1,c) (r+1,c+1)
 * (Verified: for an even cell at x=c the two cells in the odd row above sit at
 *  x=c-0.5 and x=c+0.5; for an odd cell at x=c+0.5 the two even cells above sit
 *  at x=c and x=c+1.)
 *
 * A board is { W, H, rows: color[][], fire: {} } where rows[r][c] is a small int
 * color id (>=1) or null for empty. rows[r].length === rowWidth(r).
 *
 * FIREBALL bubbles (solver-aware power-up): a board bubble may additionally carry
 * a fireball flag, tracked in a parallel `fire` map keyed "r,c" -> true. A
 * fireball matches by COLOUR exactly like a normal bubble (same clusters, same
 * pops) — the flag only changes what happens WHEN it is popped as part of a
 * colour-match cluster (>=3): it burns its ENTIRE ROW. The flag is part of board
 * identity (survives cloneBoard, appears in serialize) so the solver's memo can
 * never conflate a fireball board with a plain one. An occupied fireball cell of
 * colour k serializes as the letter A+(k-1) ('A'=colour 1) instead of the digit.
 *
 * SHOT MODEL (discrete & sound): the shooter sits at the bottom centre. A shot
 * snaps into a legal empty landing cell. Reachability is modelled as the path
 * of the shot's CENTRE: occupied bubbles are radius-0.5 discs; a landing cell is
 *   - direct-reachable if the straight segment shooter->cell-centre passes no
 *     occupied disc (viaBank:false), else
 *   - bank-reachable if a single reflection off the left OR right wall yields
 *     two unobstructed segments (viaBank:true).
 * The centre-ray model lets a shot thread the exactly-0.5 gap between two
 * touching bubbles (strict inequality) — a deterministic, enumerable rule, not
 * a physics simulation.
 */
(function (root, factory) {
  "use strict";
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.BubbleLogic = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VSPACING = Math.sqrt(3) / 2;
  var BLOCK_R = 0.5;            // occupied bubble radius for the centre-ray test
  var BLOCK_R2 = BLOCK_R * BLOCK_R;

  // -------------------------------------------------------------- geometry --

  function rowWidth(board, r) {
    return (r % 2 === 0) ? board.W : board.W - 1;
  }

  function inBounds(board, r, c) {
    if (r < 0 || r >= board.H) return false;
    return c >= 0 && c < rowWidth(board, r);
  }

  // The 6 hex neighbours of (r,c), filtered to in-bounds cells for this board.
  function neighbors(board, r, c) {
    var deltas;
    if (r % 2 === 0) {
      deltas = [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]];
    } else {
      deltas = [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]];
    }
    var out = [];
    for (var i = 0; i < deltas.length; i++) {
      var nr = r + deltas[i][0], nc = c + deltas[i][1];
      if (inBounds(board, nr, nc)) out.push([nr, nc]);
    }
    return out;
  }

  function cellCenter(board, r, c) {
    return { x: (r % 2 === 0) ? c : c + 0.5, y: r * VSPACING };
  }

  function shooterPos(board) {
    // Bottom centre, one pitch below the last row.
    return { x: (board.W - 1) / 2, y: board.H * VSPACING };
  }

  // ---------------------------------------------------------- board utils --

  function makeEmptyBoard(W, H) {
    var rows = [];
    for (var r = 0; r < H; r++) {
      var w = (r % 2 === 0) ? W : W - 1;
      var row = [];
      for (var c = 0; c < w; c++) row.push(null);
      rows.push(row);
    }
    return { W: W, H: H, rows: rows, fire: {} };
  }

  function cloneBoard(board) {
    var rows = new Array(board.rows.length);
    for (var r = 0; r < board.rows.length; r++) rows[r] = board.rows[r].slice();
    var fire = {};
    if (board.fire) { for (var k in board.fire) if (board.fire[k]) fire[k] = 1; }
    return { W: board.W, H: board.H, rows: rows, fire: fire };
  }

  // ---------------------------------------------------------- fireball flag --

  function isFire(board, r, c) {
    return !!(board.fire && board.fire[r + "," + c] && isOccupied(board, r, c));
  }

  // Mark/unmark an occupied cell as a fireball (mutates `board`; the generator
  // uses it while constructing a candidate — applyShot stays pure via clones).
  function setFire(board, r, c, on) {
    if (!board.fire) board.fire = {};
    if (on) board.fire[r + "," + c] = 1;
    else delete board.fire[r + "," + c];
    return board;
  }

  function countFire(board) {
    var n = 0;
    if (board.fire) {
      for (var k in board.fire) {
        if (!board.fire[k]) continue;
        var p = k.split(","), r = +p[0], c = +p[1];
        if (isOccupied(board, r, c)) n++;
      }
    }
    return n;
  }

  function getColor(board, r, c) {
    if (!inBounds(board, r, c)) return null;
    return board.rows[r][c];
  }

  function isOccupied(board, r, c) {
    return getColor(board, r, c) !== null;
  }

  function forEachCell(board, fn) {
    for (var r = 0; r < board.H; r++) {
      for (var c = 0; c < board.rows[r].length; c++) fn(r, c, board.rows[r][c]);
    }
  }

  function countBubbles(board) {
    var n = 0;
    forEachCell(board, function (r, c, v) { if (v !== null) n++; });
    return n;
  }

  function isCleared(board) {
    for (var r = 0; r < board.rows.length; r++) {
      var row = board.rows[r];
      for (var c = 0; c < row.length; c++) if (row[c] !== null) return false;
    }
    return true;
  }

  // Stable, single-char-per-cell serialization (colors 1..9). Rows comma-joined.
  // An occupied FIREBALL cell of colour k serializes as the letter A+(k-1) so the
  // fireball flag is part of the board identity the solver memoizes on.
  function serialize(board) {
    var parts = [];
    for (var r = 0; r < board.rows.length; r++) {
      var row = board.rows[r], s = "";
      for (var c = 0; c < row.length; c++) {
        if (row[c] === null) { s += "."; }
        else if (isFire(board, r, c)) { s += String.fromCharCode(64 + row[c]); }
        else { s += row[c]; }
      }
      parts.push(s);
    }
    return board.W + "x" + board.H + ":" + parts.join(",");
  }

  // Empty a cell on `board` (mutates): clear colour AND any fireball flag.
  function clearCell(board, r, c) {
    board.rows[r][c] = null;
    if (board.fire) delete board.fire[r + "," + c];
  }

  // -------------------------------------------------------------- clusters --

  // Flood-fill of same-color connected cells starting at (r,c).
  function cluster(board, r, c) {
    var color = getColor(board, r, c);
    if (color === null) return [];
    var seen = {};
    var stack = [[r, c]];
    var out = [];
    seen[r + "," + c] = 1;
    while (stack.length) {
      var cur = stack.pop();
      out.push({ r: cur[0], c: cur[1] });
      var nb = neighbors(board, cur[0], cur[1]);
      for (var i = 0; i < nb.length; i++) {
        var nr = nb[i][0], nc = nb[i][1], key = nr + "," + nc;
        if (!seen[key] && board.rows[nr][nc] === color) {
          seen[key] = 1;
          stack.push([nr, nc]);
        }
      }
    }
    return out;
  }

  // Set of occupied cells connected (any color) to the ceiling row (row 0).
  function ceilingAnchored(board) {
    var anchored = {};
    var stack = [];
    var c;
    for (c = 0; c < board.rows[0].length; c++) {
      if (board.rows[0][c] !== null) {
        anchored["0," + c] = 1;
        stack.push([0, c]);
      }
    }
    while (stack.length) {
      var cur = stack.pop();
      var nb = neighbors(board, cur[0], cur[1]);
      for (var i = 0; i < nb.length; i++) {
        var nr = nb[i][0], nc = nb[i][1], key = nr + "," + nc;
        if (!anchored[key] && board.rows[nr][nc] !== null) {
          anchored[key] = 1;
          stack.push([nr, nc]);
        }
      }
    }
    return anchored;
  }

  // Any occupied group not anchored to the ceiling is floating. Returns the
  // list of floating cell coords.
  function floatingCells(board) {
    var anchored = ceilingAnchored(board);
    var out = [];
    forEachCell(board, function (r, c, v) {
      if (v !== null && !anchored[r + "," + c]) out.push({ r: r, c: c });
    });
    return out;
  }

  // ------------------------------------------------------- reachability --

  function segPointDist2(ax, ay, bx, by, px, py) {
    var dx = bx - ax, dy = by - ay;
    var len2 = dx * dx + dy * dy;
    var t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    var cx = ax + t * dx, cy = ay + t * dy;
    var ex = px - cx, ey = py - cy;
    return ex * ex + ey * ey;
  }

  // Is the straight segment (ax,ay)->(bx,by) clear of every occupied bubble
  // disc, excluding the target cell (skipR,skipC)?
  function segmentClear(board, ax, ay, bx, by, skipR, skipC) {
    for (var r = 0; r < board.rows.length; r++) {
      var row = board.rows[r];
      for (var c = 0; c < row.length; c++) {
        if (row[c] === null) continue;
        if (r === skipR && c === skipC) continue;
        var ctr = cellCenter(board, r, c);
        if (segPointDist2(ax, ay, bx, by, ctr.x, ctr.y) < BLOCK_R2 - 1e-9) {
          return false;
        }
      }
    }
    return true;
  }

  function directReachable(board, r, c) {
    var s = shooterPos(board);
    var t = cellCenter(board, r, c);
    return segmentClear(board, s.x, s.y, t.x, t.y, r, c);
  }

  // Single wall-bounce. Reflect the target across a wall, aim straight at the
  // mirror; the bounce point is where that ray crosses the wall. Require the
  // crossing to lie between shooter and mirror and both real sub-segments to be
  // unobstructed.
  function bankReachable(board, r, c) {
    var s = shooterPos(board);
    var t = cellCenter(board, r, c);
    var walls = [-0.5, board.W - 0.5];   // left wall, right wall (bubble edges)
    for (var w = 0; w < walls.length; w++) {
      var wall = walls[w];
      var mx = 2 * wall - t.x;           // mirror of target across the wall
      var my = t.y;
      var denom = mx - s.x;
      if (Math.abs(denom) < 1e-9) continue;
      var k = (wall - s.x) / denom;      // param along shooter->mirror to wall
      if (k <= 1e-9 || k >= 1 - 1e-9) continue;
      var by = s.y + k * (my - s.y);
      if (by < -1e-9 || by > s.y + 1e-9) continue;
      // shooter -> bounce, then bounce -> real target, both must be clear.
      if (segmentClear(board, s.x, s.y, wall, by, r, c) &&
          segmentClear(board, wall, by, t.x, t.y, r, c)) {
        return true;
      }
    }
    return false;
  }

  // Every empty cell that (a) touches the ceiling row OR an existing bubble AND
  // (b) is reachable. Tagged { r, c, viaBank }. Deterministic row-major order.
  // A cell reachable directly is returned viaBank:false even if also bankable.
  function legalLandingCells(board) {
    var out = [];
    for (var r = 0; r < board.H; r++) {
      var w = rowWidth(board, r);
      for (var c = 0; c < w; c++) {
        if (board.rows[r][c] !== null) continue;
        // adjacency gate
        var adjacent = (r === 0);
        if (!adjacent) {
          var nb = neighbors(board, r, c);
          for (var i = 0; i < nb.length; i++) {
            if (board.rows[nb[i][0]][nb[i][1]] !== null) { adjacent = true; break; }
          }
        }
        if (!adjacent) continue;
        // reachability gate
        if (directReachable(board, r, c)) {
          out.push({ r: r, c: c, viaBank: false });
        } else if (bankReachable(board, r, c)) {
          out.push({ r: r, c: c, viaBank: true });
        }
      }
    }
    return out;
  }

  // ------------------------------------------------------------- applyShot --

  // Pure: place `color` at cell, pop its cluster if >=3, resolve any FIREBALL
  // row-burns (with chain) triggered by that pop, THEN drop floaters.
  // Returns { board, popped, dropped, burned, poppedCells, droppedCells,
  //           burnedCells }.
  // Burn semantics (SPEC): when a fireball bubble is popped as part of a colour-
  // match cluster (>=3), it burns its ENTIRE ROW — every occupied cell in that
  // row is removed. Chain: if burning a row consumes MORE fireballs, burn their
  // rows too, to a deterministic fixpoint. Fireballs only ignite on a colour-
  // match pop; a fireball that merely drops as a floater does NOT burn. Burns are
  // resolved BEFORE computing floating drops. Input board is never mutated.
  // Does NOT validate legality/reachability (the solver enumerates only legal
  // cells); it faithfully applies the match+burn+drop rules.
  function applyShot(board, cell, color) {
    var b = cloneBoard(board);
    var r = cell.r, c = cell.c;
    b.rows[r][c] = color;   // the shot itself is always a plain (non-fire) bubble

    var group = cluster(b, r, c);
    var popped = 0, poppedCells = [];
    var burnedCells = [];
    var removeKeys = {};          // every cell to remove: cluster + burned rows
    if (group.length >= 3) {
      popped = group.length;
      poppedCells = group;
      for (var i = 0; i < group.length; i++) {
        removeKeys[group[i].r + "," + group[i].c] = 1;
      }

      // Seed the burn worklist with the rows of every fireball in the popped
      // cluster, then run the chain to a fixpoint. A fireball is "consumed" once
      // it is in removeKeys; burning its row removes the whole row and may
      // consume further fireballs whose rows are then burned too.
      var rowsToBurn = [];
      var rowQueued = {};
      function queueRow(rr) { if (!rowQueued[rr]) { rowQueued[rr] = 1; rowsToBurn.push(rr); } }
      for (i = 0; i < group.length; i++) {
        if (isFire(b, group[i].r, group[i].c)) queueRow(group[i].r);
      }
      while (rowsToBurn.length) {
        var br = rowsToBurn.pop();
        var w = rowWidth(b, br);
        for (var bc = 0; bc < w; bc++) {
          if (b.rows[br][bc] === null) continue;
          var key = br + "," + bc;
          if (!removeKeys[key]) {
            removeKeys[key] = 1;
            burnedCells.push({ r: br, c: bc });   // burned = removed, not colour-popped
          }
          // a fireball consumed by this burn ignites its own row too (chain).
          if (isFire(b, br, bc)) queueRow(br);
        }
      }

      for (var k in removeKeys) {
        var pk = k.split(","); clearCell(b, +pk[0], +pk[1]);
      }
    }

    var burned = burnedCells.length;

    var dropped = 0, droppedCells = [];
    if (popped > 0) {
      var floaters = floatingCells(b);
      for (var j = 0; j < floaters.length; j++) {
        clearCell(b, floaters[j].r, floaters[j].c);
      }
      dropped = floaters.length;
      droppedCells = floaters;
    }

    return {
      board: b,
      popped: popped,
      dropped: dropped,
      burned: burned,
      poppedCells: poppedCells,
      droppedCells: droppedCells,
      burnedCells: burnedCells
    };
  }

  // ------------------------------------------------------------- bombBlast --

  // Pure engine helper for the OPTIONAL bomb power-up (NOT solver-modeled).
  // Removes every occupied cell whose cell-centre Euclidean distance (in unit
  // space) from `center`'s cell centre is within `radius`, REGARDLESS of colour,
  // then drops floaters. Does NOT ignite fireballs (removal only) and does NOT
  // mutate the input board. `center` is a { r, c } cell.
  // Returns { board, popped, poppedCells, droppedCells }.
  function bombBlast(board, center, radius) {
    var b = cloneBoard(board);
    var cc = cellCenter(b, center.r, center.c);
    var rad2 = radius * radius + 1e-9;
    var poppedCells = [];
    for (var r = 0; r < b.rows.length; r++) {
      var row = b.rows[r];
      for (var c = 0; c < row.length; c++) {
        if (row[c] === null) continue;
        var p = cellCenter(b, r, c);
        var dx = p.x - cc.x, dy = p.y - cc.y;
        if (dx * dx + dy * dy <= rad2) poppedCells.push({ r: r, c: c });
      }
    }
    for (var i = 0; i < poppedCells.length; i++) {
      clearCell(b, poppedCells[i].r, poppedCells[i].c);
    }
    var droppedCells = [];
    if (poppedCells.length) {
      var floaters = floatingCells(b);
      for (var j = 0; j < floaters.length; j++) {
        clearCell(b, floaters[j].r, floaters[j].c);
      }
      droppedCells = floaters;
    }
    return {
      board: b,
      popped: poppedCells.length,
      poppedCells: poppedCells,
      droppedCells: droppedCells
    };
  }

  return {
    VSPACING: VSPACING,
    BLOCK_R: BLOCK_R,
    rowWidth: rowWidth,
    inBounds: inBounds,
    neighbors: neighbors,
    cellCenter: cellCenter,
    shooterPos: shooterPos,
    makeEmptyBoard: makeEmptyBoard,
    cloneBoard: cloneBoard,
    getColor: getColor,
    isOccupied: isOccupied,
    isFire: isFire,
    setFire: setFire,
    countFire: countFire,
    clearCell: clearCell,
    forEachCell: forEachCell,
    countBubbles: countBubbles,
    isCleared: isCleared,
    serialize: serialize,
    cluster: cluster,
    ceilingAnchored: ceilingAnchored,
    floatingCells: floatingCells,
    directReachable: directReachable,
    bankReachable: bankReachable,
    legalLandingCells: legalLandingCells,
    applyShot: applyShot,
    bombBlast: bombBlast
  };
});
