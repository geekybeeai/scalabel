"use strict";
// node --test tools/batch_review/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ReviewLog } = require("../reviews.js");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "br-rev-"));
const rect = { kind: "rect", x: 1, y: 2, w: 3, h: 4 };
const mk = (log, extra, opts) => log.append({ type: "create", project: "p", frame: "items/a/1.png", name: " Ann ",
  note: "gap", shape: rect, ...extra }, { pc: "10.0.0.7", ...opts });
const lines = (f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean);

test("create, reply, fixed, reopen, delete, restore -> state and history", () => {
  const log = new ReviewLog(path.join(tmp(), "reviews", "reviews.jsonl"));
  const c = mk(log);
  assert.equal(c.code, 200);
  const m = c.mark;
  assert.equal(m.author, "Ann"); assert.equal(m.status, "open"); assert.equal(m.pc, "10.0.0.7");
  assert.equal(m.project, "p"); assert.equal(m.frame, "items/a/1.png"); assert.equal(m.note, "gap");
  assert.deepEqual(m.shape, rect); assert.equal(m.deleted, false);
  assert.equal(log.append({ type: "reply", mark: m.id, name: "Bo", text: "fixed, check" }, { pc: "10.0.0.8" }).code, 200);
  assert.equal(log.append({ type: "status", mark: m.id, name: "Bo", to: "fixed" }, { pc: "10.0.0.8" }).mark.status, "fixed");
  log.append({ type: "status", mark: m.id, name: "Ann", to: "open", text: "still wrong" }, { pc: "10.0.0.7" });
  assert.equal(log.append({ type: "delete", mark: m.id, name: "Ann" }, { pc: "10.0.0.7" }).mark.deleted, true);
  const r = log.append({ type: "restore", mark: m.id, name: "Ann" }, { pc: "10.0.0.7" }).mark;
  assert.equal(r.status, "open"); assert.equal(r.deleted, false);
  assert.equal(r.replies.length, 1); assert.equal(r.replies[0].name, "Bo"); assert.equal(r.replies[0].text, "fixed, check");
  assert.deepEqual(r.history.map((h) => h.type + (h.to ? ":" + h.to : "")),
    ["create", "reply", "status:fixed", "status:open", "delete", "restore"]);
  assert.equal(r.history[3].pc, "10.0.0.7"); assert.equal(r.history[3].text, "still wrong"); assert.equal(r.history[3].name, "Ann");
  assert.equal(r.history[2].pc, "10.0.0.8");
  assert.ok(r.history.every((h) => !Number.isNaN(Date.parse(h.t))));
});

test("every stored line has the required fields", () => {
  const f = path.join(tmp(), "r.jsonl"), log = new ReviewLog(f);
  const m = mk(log).mark;
  log.append({ type: "reply", mark: m.id, name: "Bo", text: "ok" }, { pc: "10.0.0.8" });
  for (const l of lines(f).map((x) => JSON.parse(x))) {
    for (const k of ["id", "mark", "type", "t", "pc", "name", "project", "frame"]) assert.ok(l[k], `${l.type} has ${k}`);
    assert.equal(l.mark, m.id);
  }
});

test("replayed after restart, file only grows", () => {
  const f = path.join(tmp(), "r.jsonl"), log = new ReviewLog(f);
  const m = mk(log).mark;
  let size = fs.statSync(f).size;
  for (const a of [{ type: "reply", mark: m.id, name: "Bo", text: "x" }, { type: "status", mark: m.id, name: "Bo", to: "fixed" },
    { type: "delete", mark: m.id, name: "Bo", text: "dup" }]) {
    log.append(a, { pc: "1.2.3.4" });
    const s = fs.statSync(f).size;
    assert.ok(s > size); size = s;
  }
  assert.equal(lines(f).length, 4);
  assert.deepEqual(new ReviewLog(f).marksFor("p"), log.marksFor("p"));
  assert.deepEqual(log.marksFor("other"), []);
});

test("concurrent actions both kept", () => {
  const f = path.join(tmp(), "r.jsonl"), log = new ReviewLog(f), now = new Date("2026-12-14T10:00:00Z");
  const m = mk(log, {}, { now }).mark;
  log.append({ type: "status", mark: m.id, name: "Ann", to: "fixed" }, { pc: "10.0.0.7", now });
  log.append({ type: "reply", mark: m.id, name: "Bo", text: "same second" }, { pc: "10.0.0.8", now });
  const got = log.marksFor("p")[0];
  assert.deepEqual(got.history.map((h) => h.pc), ["10.0.0.7", "10.0.0.7", "10.0.0.8"]);
  assert.equal(got.status, "fixed");
  assert.equal(lines(f).length, 3);
});

test("bad lines skipped", () => {
  const d = tmp(), f = path.join(d, "reviews.jsonl");
  const log = new ReviewLog(f);
  mk(log);
  fs.appendFileSync(f, "{not json\n");
  fs.appendFileSync(f, JSON.stringify({ id: "z", mark: "nope", type: "reply", t: "2026-12-14T00:00:00Z", pc: "x", name: "a", text: "b", project: "p", frame: "f" }) + "\n");
  fs.appendFileSync(f, '{"id":"half","mark":'); // cut off, no newline
  const again = new ReviewLog(f);
  assert.equal(again.marksFor("p").length, 1);
  assert.equal(again.warnings.length, 3);
  assert.ok(again.warnings.every((w) => /^reviews\.jsonl:\d+: skipped/.test(w)), again.warnings.join("\n"));
  // a later append starts on its own line, after the cut-off one
  assert.equal(again.append({ type: "reply", mark: again.marksFor("p")[0].id, name: "a", text: "b" }, { pc: "x" }).code, 200);
  assert.equal(new ReviewLog(f).marksFor("p")[0].replies.length, 1);
});

test("validation", () => {
  const log = new ReviewLog(path.join(tmp(), "r.jsonl"));
  assert.equal(mk(log, { name: "  " }).code, 400);
  assert.equal(mk(log, { note: "" }).code, 400);
  assert.equal(mk(log, { note: "x".repeat(2001) }).code, 400);
  assert.equal(mk(log, { name: "x".repeat(61) }).code, 400);
  assert.equal(mk(log, { project: "" }).code, 400);
  assert.equal(mk(log, { shape: { kind: "rect", x: 1, y: 2, w: 0, h: 4 } }).code, 400);
  assert.equal(mk(log, { shape: { kind: "circle", cx: 1, cy: "a", r: 4 } }).code, 400);
  assert.equal(mk(log, { shape: { kind: "blob" } }).code, 400);
  assert.equal(mk(log, { shape: { kind: "part", label_id: "L", category: "c", points: [[1, 1]] } }).code, 400);
  assert.equal(mk(log, { shape: { kind: "line", label_id: "L", category: "c", points: [[1, 1], [2, NaN]] } }).code, 400);
  assert.equal(mk(log, { shape: { kind: "line", label_id: "L", category: "c", points: [[1, 1], [2, 2]] } }).code, 200);
  assert.equal(log.append({ type: "reply", mark: "nope", name: "a", text: "b" }, { pc: "x" }).code, 404);
  assert.equal(log.append({ type: "bogus", name: "a" }, { pc: "x" }).code, 400);
  const m = mk(log).mark;
  assert.equal(log.append({ type: "reply", mark: m.id, name: "a", text: " " }, { pc: "x" }).code, 400);
  assert.equal(log.append({ type: "status", mark: m.id, name: "a", to: "open" }, { pc: "x" }).code, 400);
  assert.equal(log.append({ type: "status", mark: m.id, name: "a", to: "done" }, { pc: "x" }).code, 400);
  assert.equal(log.append({ type: "restore", mark: m.id, name: "a" }, { pc: "x" }).code, 400);
  assert.equal(log.append({ type: "delete", mark: m.id, name: "a", text: "x".repeat(2001) }, { pc: "x" }).code, 400);
});

test("daily backup before first append of the day", () => {
  const d = tmp(), f = path.join(d, "reviews.jsonl");
  const log = new ReviewLog(f);
  const m = mk(log, {}, { now: new Date("2026-12-13T10:00:00Z") }).mark;
  assert.equal(fs.readdirSync(d).filter((x) => x.includes(".bak-")).length, 0); // nothing to back up yet
  const before = fs.readFileSync(f, "utf8");
  log.append({ type: "reply", mark: m.id, name: "a", text: "b" }, { pc: "x", now: new Date("2026-12-14T10:00:00Z") });
  const bak = path.join(d, "reviews.jsonl.bak-20261214");
  assert.equal(fs.readFileSync(bak, "utf8"), before);
  log.append({ type: "reply", mark: m.id, name: "a", text: "c" }, { pc: "x", now: new Date("2026-12-14T11:00:00Z") });
  assert.equal(fs.readFileSync(bak, "utf8"), before);
});

test("freehand shapes: closed outlines only (no open strokes, no brush)", () => {
  const log = new ReviewLog(path.join(tmp(), "r.jsonl"));
  const sh = (shape) => mk(log, { shape }).code;
  assert.equal(sh({ kind: "free", closed: false, points: [[0, 0], [5, 0], [5, 5]] }), 400); // Free and Polygon always close
  assert.equal(sh({ kind: "free", closed: true, points: [[0, 0], [5, 0], [5, 5]] }), 200);
  assert.equal(sh({ kind: "free", closed: true, points: [[0, 0], [5, 5]] }), 400); // an outline needs 3 points
  assert.equal(sh({ kind: "free", closed: "yes", points: [[0, 0], [5, 5], [1, 1]] }), 400);
  assert.equal(sh({ kind: "brush", width: 12, points: [[0, 0], [5, 5]] }), 400); // Brush was removed
  const m = mk(log, { shape: { kind: "free", closed: true, points: [[0, 0], [5, 0], [5, 5]], extra: 1 } }).mark;
  assert.deepEqual(m.shape, { kind: "free", closed: true, points: [[0, 0], [5, 0], [5, 5]] });
});

test("a mark's outline or line is capped at 5000 points", () => {
  const log = new ReviewLog(path.join(tmp(), "r.jsonl"));
  const ring = (n) => Array.from({ length: n }, (_, k) => [Math.cos(k), Math.sin(k)]);
  assert.equal(mk(log, { shape: { kind: "free", closed: true, points: ring(5000) } }).code, 200);
  assert.equal(mk(log, { shape: { kind: "free", closed: true, points: ring(5001) } }).code, 400);
  assert.equal(mk(log, { shape: { kind: "line", label_id: "L", category: "c", points: ring(5001) } }).code, 400);
});

test("a refused shape names the shapes that are allowed", () => {
  const r = mk(new ReviewLog(path.join(tmp(), "r.jsonl")), { shape: { kind: "brush", width: 3, points: [[0, 0], [1, 1]] } });
  assert.equal(r.code, 400);
  assert.match(r.error, /line/); assert.match(r.error, /lasso|polygon/i);
  assert.doesNotMatch(r.error, /rectangle|circle/);
});

test("marks made with removed tools (rect, circle, part, free) still load from the log", () => {
  const f = path.join(tmp(), "r.jsonl"), log = new ReviewLog(f);
  mk(log, { shape: { kind: "rect", x: 1, y: 1, w: 2, h: 2 } });
  mk(log, { shape: { kind: "circle", cx: 5, cy: 5, r: 2 } });
  mk(log, { shape: { kind: "part", label_id: "L", category: "c", points: [[0, 0], [3, 3]] } });
  mk(log, { shape: { kind: "free", closed: true, points: [[0, 0], [4, 0], [4, 4]] } });
  const again = new ReviewLog(f); again.load();
  assert.deepEqual(again.marksFor("p").map((m) => m.shape.kind).sort(), ["circle", "free", "part", "rect"]);
  assert.equal(again.warnings.length, 0);
});
