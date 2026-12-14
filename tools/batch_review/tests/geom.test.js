"use strict";
// node --test tools/batch_review/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../static/geom.js");

test("flattenPoly: straight L segments unchanged", () => {
  assert.deepEqual(G.flattenPoly({ vertices: [[0, 0], [10, 0], [10, 10]], types: "LLL", closed: false }),
    [[0, 0], [10, 0], [10, 10]]);
});

test("flattenPoly: one cubic -> 17 points ending at the end vertex", () => {
  const p = G.flattenPoly({ vertices: [[0, 0], [0, 10], [10, 10], [10, 0]], types: "LCCL", closed: false });
  assert.equal(p.length, 17);
  assert.deepEqual(p[0], [0, 0]);
  assert.deepEqual(p[16], [10, 0]);
  assert.deepEqual(p[8], [5, 7.5]); // cubic midpoint
});

test("flattenPoly: closed appends first point", () => {
  const p = G.flattenPoly({ vertices: [[0, 0], [10, 0], [10, 10]], types: "LLL", closed: true });
  assert.deepEqual(p[p.length - 1], [0, 0]);
});

test("project", () => {
  const pts = [[0, 0], [10, 0], [10, 10]];
  assert.equal(G.polyLength(pts), 20);
  const a = G.project(pts, [4, 3]);
  assert.equal(a.s, 4); assert.equal(a.dist, 3); assert.deepEqual(a.point, [4, 0]);
});

test("bounds of each kind", () => {
  assert.deepEqual(G.bounds({ kind: "rect", x: 1, y: 2, w: 3, h: 4 }), { x: 1, y: 2, w: 3, h: 4 });
  assert.deepEqual(G.bounds({ kind: "circle", cx: 5, cy: 5, r: 2 }), { x: 3, y: 3, w: 4, h: 4 });
  assert.deepEqual(G.bounds({ kind: "part", points: [[1, 9], [4, 2]] }), { x: 1, y: 2, w: 3, h: 7 });
});

test("labelState same / changed / gone", () => {
  const poly = { vertices: [[0, 0], [10, 0]], types: "LL", closed: false };
  const shape = { kind: "line", points: [[0, 0], [10, 0]] };
  assert.equal(G.labelState(shape, { poly2d: [poly] }), "same");
  assert.equal(G.labelState(shape, { poly2d: [{ ...poly, vertices: [[0, 0], [10, 5]] }] }), "changed");
  assert.equal(G.labelState(shape, { poly2d: [{ ...poly, vertices: [[0, 0], [20, 0]] }] }), "changed"); // longer
  assert.equal(G.labelState({ kind: "part", points: [[2, 0], [5, 0]] }, { poly2d: [{ ...poly, vertices: [[0, 0], [20, 0]] }] }), "same");
  assert.equal(G.labelState(shape, null), "gone");
});

test("orderMarks: image, then top, then left; numbering", () => {
  const r = (y, x) => ({ kind: "rect", x, y, w: 1, h: 1 });
  const ms = G.orderMarks([{ index: 1, shape: r(5, 0) }, { index: 0, shape: r(9, 0) },
    { index: 1, shape: r(2, 7) }, { index: null, shape: r(0, 0) }]);
  assert.deepEqual(ms.map((m) => m.num), ["#1.1", "#2.1", "#2.2", "#?.1"]);
  assert.deepEqual(ms.map((m) => m.shape.y), [9, 2, 5, 0]);
});

test("bounds of a freehand outline", () => {
  assert.deepEqual(G.bounds({ kind: "free", closed: true, points: [[1, 2], [5, 2], [3, 8]] }), { x: 1, y: 2, w: 4, h: 6 });
});

test("simplify keeps the shape with fewer points", () => {
  const pts = []; for (let i = 0; i <= 100; i++) pts.push([i, 0]);
  assert.deepEqual(G.simplify(pts, 0.5), [[0, 0], [100, 0]]);
  const corner = [[0, 0], [5, 0.1], [10, 0], [10, 5], [10, 10]];
  assert.deepEqual(G.simplify(corner, 0.5), [[0, 0], [10, 0], [10, 10]]);
});

test("hit: which mark is under a point", () => {
  const sq = { kind: "free", closed: true, points: [[0, 0], [10, 0], [10, 10], [0, 10]] };
  assert.equal(G.hit(sq, [5, 5], 1), true); // inside a closed outline
  assert.equal(G.hit(sq, [10.5, 5], 1), true); // on its edge
  assert.equal(G.hit(sq, [13, 5], 1), false);
  assert.equal(G.hit({ kind: "line", label_id: "L", points: [[0, 0], [10, 0]] }, [5, 0.5], 1), true); // a line: only near it
  assert.equal(G.hit({ kind: "line", label_id: "L", points: [[0, 0], [10, 0]] }, [5, 3], 1), false);
  assert.equal(G.hit({ kind: "rect", x: 0, y: 0, w: 4, h: 4 }, [2, 2], 1), true);
  assert.equal(G.hit({ kind: "circle", cx: 0, cy: 0, r: 3 }, [3.5, 0], 1), true);
  assert.equal(G.hit({ kind: "part", points: [[0, 0], [10, 0]] }, [5, 0.8], 1), true);
});

test("contentBox: the part of an image that is not black border", () => {
  const w = 10, h = 8, px = new Uint8ClampedArray(w * h * 4); // all black, opaque
  for (let k = 3; k < px.length; k += 4) px[k] = 255;
  const paint = (i, j, v) => { const k = (j * w + i) * 4; px[k] = px[k + 1] = px[k + 2] = v; };
  assert.equal(G.contentBox(px, w, h), null); // nothing but black: no box
  paint(2, 3, 120); paint(6, 5, 200); paint(4, 4, 8); // two real pixels, one near-black speck (ignored)
  assert.deepEqual(G.contentBox(px, w, h), { x: 0.2, y: 0.375, w: 0.5, h: 0.375 }); // fractions of the image, end pixel included
  const k = (7 * w + 9) * 4; px[k] = 255; px[k + 3] = 0; // a bright but transparent pixel does not count
  assert.deepEqual(G.contentBox(px, w, h), { x: 0.2, y: 0.375, w: 0.5, h: 0.375 });
});
