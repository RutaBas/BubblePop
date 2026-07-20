/*
 * Bubble-Pop app-icon generator — renders the Fizz brandmark (a cluster of
 * soft pastel bubbles with a top sheen, on a warm dawn-cream field) to PNG at
 * 180 / 192 / 512 px.
 *
 * Zero dependencies: a tiny hand-rolled PNG encoder (zlib is built into Node)
 * plus a supersampled software rasteriser. Run with:
 *     node icons/generate-icons.js
 * Produces icons/icon-180.png, icon-192.png, icon-512.png.
 */
"use strict";
var zlib = require("zlib");
var fs = require("fs");
var path = require("path");

// -- palette (Fizz) -----------------------------------------------------------
var CREAM = [0xF7, 0xF0, 0xE7];
var CREAM2 = [0xF0, 0xD9, 0xC4];
var SAGE = [0xA7, 0xB5, 0x8C];
var BLUSH = [0xDC, 0xA0, 0xA4];
var SKY = [0x9D, 0xB7, 0xC4];
var BUTTER = [0xE6, 0xC8, 0x8C];
var LAV = [0xB3, 0xA4, 0xBD];

// -- PNG encoder --------------------------------------------------------------
function crcTable() {
  var t = [];
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
}
var CRC = crcTable();
function crc32(buf) {
  var c = 0xffffffff;
  for (var i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  var len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  var t = Buffer.from(type, "ascii");
  var crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePNG(w, h, rgba) {
  var sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  var ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  var stride = w * 4;
  var raw = Buffer.alloc((stride + 1) * h);
  for (var y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  var idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

// -- supersampled rasteriser --------------------------------------------------
function render(size) {
  var SS = 4;
  var W = size * SS;
  var buf = new Float32Array(W * W * 3);

  function px(x, y, rgb, a) {
    if (x < 0 || y < 0 || x >= W || y >= W || a <= 0) return;
    var i = (y * W + x) * 3, ia = 1 - a;
    buf[i] = buf[i] * ia + rgb[0] * a;
    buf[i + 1] = buf[i + 1] * ia + rgb[1] * a;
    buf[i + 2] = buf[i + 2] * ia + rgb[2] * a;
  }

  // dawn-cream vertical wash with a soft sun-glow top
  for (var y = 0; y < W; y++) {
    var v = y / W;
    for (var x = 0; x < W; x++) {
      var i = (y * W + x) * 3;
      var r = CREAM[0] * (1 - v) + CREAM2[0] * v;
      var g = CREAM[1] * (1 - v) + CREAM2[1] * v;
      var b = CREAM[2] * (1 - v) + CREAM2[2] * v;
      // sun glow near top center
      var gd = Math.hypot(x - W / 2, y - W * 0.16) / (W * 0.6);
      if (gd < 1) { var s = (1 - gd) * 0.18; r += (0xE0 - r) * s; g += (0x99 - g) * s; b += (0x6a - b) * s; }
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b;
    }
  }

  // a soft glassy bubble: colored body + white top sheen + faint drop shadow
  function bubble(cx, cy, r, rgb) {
    // drop shadow
    var sh = r * 0.14;
    for (var yy = Math.max(0, (cy - r) | 0); yy <= Math.min(W - 1, cy + r + sh); yy++) {
      for (var xx = Math.max(0, (cx - r) | 0); xx <= Math.min(W - 1, cx + r); xx++) {
        var ds = Math.hypot(xx + 0.5 - cx, yy + 0.5 - (cy + sh));
        var a = Math.max(0, Math.min(1, r + 0.5 - ds)) * 0.12;
        px(xx, yy, [0x46, 0x3b, 0x36], a);
      }
    }
    // body with a lighter top (sheen) toward 34%,30%
    var minx = Math.max(0, (cx - r) | 0), maxx = Math.min(W - 1, Math.ceil(cx + r));
    var miny = Math.max(0, (cy - r) | 0), maxy = Math.min(W - 1, Math.ceil(cy + r));
    for (var by = miny; by <= maxy; by++) {
      for (var bx = minx; bx <= maxx; bx++) {
        var d = Math.hypot(bx + 0.5 - cx, by + 0.5 - cy);
        var a2 = Math.max(0, Math.min(1, r + 0.5 - d));
        if (a2 <= 0) continue;
        // sheen: blend toward white near upper-left highlight point
        var hx = cx - r * 0.3, hy = cy - r * 0.38;
        var hd = Math.hypot(bx + 0.5 - hx, by + 0.5 - hy) / (r * 0.9);
        var t = Math.max(0, 1 - hd);
        var col = [
          rgb[0] + (255 - rgb[0]) * t * 0.6,
          rgb[1] + (255 - rgb[1]) * t * 0.6,
          rgb[2] + (255 - rgb[2]) * t * 0.6
        ];
        px(bx, by, col, a2);
      }
    }
    // crisp little specular dot
    var sx = cx - r * 0.34, sy = cy - r * 0.42, sr = r * 0.22;
    for (var wy = Math.max(0, (sy - sr) | 0); wy <= Math.min(W - 1, sy + sr); wy++) {
      for (var wx = Math.max(0, (sx - sr) | 0); wx <= Math.min(W - 1, sx + sr); wx++) {
        var sd = Math.hypot(wx + 0.5 - sx, wy + 0.5 - sy);
        var sa = Math.max(0, Math.min(1, sr + 0.5 - sd)) * 0.7;
        px(wx, wy, [255, 255, 255], sa);
      }
    }
  }

  // cluster layout in a 0..100 design space, mapped with margin
  var pad = W * 0.13, scale = (W - 2 * pad) / 100;
  function M(x) { return pad + x * scale; }
  var br = 20 * scale;
  bubble(M(37), M(34), br, SKY);
  bubble(M(63), M(32), br, BLUSH);
  bubble(M(28), M(60), br, SAGE);
  bubble(M(52), M(60), br * 1.06, BUTTER);
  bubble(M(74), M(58), br, LAV);

  // downsample SS -> size
  var out = Buffer.alloc(size * size * 4);
  for (var oy = 0; oy < size; oy++) for (var ox = 0; ox < size; ox++) {
    var rr = 0, gg = 0, bb = 0;
    for (var syy = 0; syy < SS; syy++) for (var sxx = 0; sxx < SS; sxx++) {
      var si = ((oy * SS + syy) * W + (ox * SS + sxx)) * 3;
      rr += buf[si]; gg += buf[si + 1]; bb += buf[si + 2];
    }
    var n = SS * SS, oi = (oy * size + ox) * 4;
    out[oi] = Math.round(rr / n); out[oi + 1] = Math.round(gg / n);
    out[oi + 2] = Math.round(bb / n); out[oi + 3] = 255;
  }
  return encodePNG(size, size, out);
}

[180, 192, 512].forEach(function (s) {
  var png = render(s);
  var file = path.join(__dirname, "icon-" + s + ".png");
  fs.writeFileSync(file, png);
  console.log("wrote", file, png.length, "bytes");
});
