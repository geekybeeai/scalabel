"use strict";
// Geometry shared by the page (global Geom) and the server (require): Scalabel poly2d lines
// flattened to points, a stretch of a line, mark bounds, and the comments order.
var Geom = (function () {
  var STEPS = 16; // straight pieces per cubic Bezier

  /** [[x, y], ...] of a Scalabel poly2d, its "C" vertices treated as cubic Bezier control
   *  points exactly as app.js pathD draws it; a closed poly ends at its first point. */
  function flattenPoly(poly) {
    var v = poly.vertices || [], t = poly.types || "", n = v.length;
    if (!n) return [];
    var at = function (k) { return v[k % n]; };
    var out = [[v[0][0], v[0][1]]], i = 1;
    while (i < n) {
      if (t[i] === "C") {
        var p0 = out[out.length - 1], c1 = at(i), c2 = at(i + 1), p3 = at(i + 2);
        for (var s = 1; s <= STEPS; s++) {
          var u = s / STEPS, a = (1 - u) * (1 - u) * (1 - u), b = 3 * (1 - u) * (1 - u) * u,
            c = 3 * (1 - u) * u * u, d = u * u * u;
          out.push([a * p0[0] + b * c1[0] + c * c2[0] + d * p3[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p3[1]]);
        }
        i += 3;
      } else { out.push([v[i][0], v[i][1]]); i += 1; }
    }
    if (poly.closed) out.push([v[0][0], v[0][1]]);
    return out;
  }

  function seg(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }

  function polyLength(pts) {
    var L = 0;
    for (var i = 1; i < pts.length; i++) L += seg(pts[i - 1], pts[i]);
    return L;
  }

  /** The nearest point of the line to p: {s: distance along the line, dist, point}. */
  function project(pts, p) {
    var best = { s: 0, dist: Infinity, point: pts[0] ? [pts[0][0], pts[0][1]] : [0, 0] }, run = 0;
    if (pts.length === 1) best.dist = seg(pts[0], p);
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], L = seg(a, b);
      var k = L > 0 ? ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (L * L) : 0;
      k = Math.max(0, Math.min(1, k));
      var q = [a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])], d = seg(q, p);
      if (d < best.dist) best = { s: run + k * L, dist: d, point: q };
      run += L;
    }
    return best;
  }

  function pointAt(pts, s) {
    var run = 0;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], L = seg(a, b);
      if (run + L >= s) { var k = L > 0 ? (s - run) / L : 0; return [a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])]; }
      run += L;
    }
    var e = pts[pts.length - 1];
    return [e[0], e[1]];
  }

  /** The stretch of the line between distances s0 and s1 (either order). */
  function slice(pts, s0, s1) {
    var lo = Math.min(s0, s1), hi = Math.max(s0, s1), out = [pointAt(pts, lo)], run = 0;
    for (var i = 1; i < pts.length; i++) {
      run += seg(pts[i - 1], pts[i]);
      if (run > lo && run < hi) out.push([pts[i][0], pts[i][1]]);
    }
    out.push(pointAt(pts, hi));
    return out;
  }

  function bounds(shape) {
    if (shape.kind === "rect") return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
    if (shape.kind === "circle") return { x: shape.cx - shape.r, y: shape.cy - shape.r, w: 2 * shape.r, h: 2 * shape.r };
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    (shape.points || []).forEach(function (p) {
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    });
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** How a line/part mark compares with the live label of the same id: "gone" (no label),
   *  "same" (every stored point within 1 px of one of its lines and, for a whole line, that
   *  line's length within 2 px), else "changed". */
  function labelState(shape, label) {
    if (!label) return "gone";
    var pts = shape.points || [];
    var polys = (label.poly2d || []).map(flattenPoly);
    for (var i = 0; i < polys.length; i++) {
      var line = polys[i];
      if (!line.length) continue;
      var near = pts.every(function (p) { return project(line, p).dist <= 1; });
      if (near && (shape.kind !== "line" || Math.abs(polyLength(line) - polyLength(pts)) <= 2)) return "same";
    }
    return "changed";
  }

  /** Marks sorted by image index (null last), then top edge, then left edge, then creation
   *  time; each gets num "#<image>.<k>". Returns a new array of the same objects. */
  function orderMarks(marks) {
    var key = function (m) { return m.index === null || m.index === undefined ? Infinity : m.index; };
    var out = marks.slice().sort(function (a, b) {
      var ba = bounds(a.shape), bb = bounds(b.shape);
      return key(a) - key(b) || ba.y - bb.y || ba.x - bb.x || String(a.created || "").localeCompare(String(b.created || ""));
    });
    var last = null, k = 0;
    out.forEach(function (m) {
      var img = key(m) === Infinity ? "?" : String(m.index + 1);
      k = img === last ? k + 1 : 1; last = img;
      m.num = "#" + img + "." + k;
    });
    return out;
  }

  return { flattenPoly: flattenPoly, polyLength: polyLength, project: project, slice: slice,
    bounds: bounds, labelState: labelState, orderMarks: orderMarks };
})();
if (typeof module !== "undefined") module.exports = Geom;
