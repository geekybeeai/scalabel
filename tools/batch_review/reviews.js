"use strict";
/**
 * Review marks of Batch Review, kept in an add-only log (one JSON line per action:
 * create / reply / status / delete / restore). The file is only ever appended to; the
 * marks are rebuilt by replaying it. Node built-ins only.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const TYPES = new Set(["create", "reply", "status", "delete", "restore"]);
const MAX_NAME = 60, MAX_TEXT = 2000, MAX_WARN = 20;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const str = (v) => (typeof v === "string" ? v.trim() : "");

const MAX_POINTS = 5000; // per line or outline: the log is add-only, so one huge mark would stay forever
const okPoints = (pts, min) => Array.isArray(pts) && pts.length >= min && pts.length <= MAX_POINTS
  && pts.every((p) => Array.isArray(p) && p.length >= 2 && isNum(p[0]) && isNum(p[1]));

/** The shape with only its known fields, or null when it is not a valid mark shape.
 *  New marks are lines and lasso / polygon outlines; rect, circle and part come from tools
 *  removed on 2026-12-14 and stay valid so older marks keep loading. */
function cleanShape(s) {
  if (!s || typeof s !== "object") return null;
  if (s.kind === "rect") {
    return [s.x, s.y, s.w, s.h].every(isNum) && s.w > 0 && s.h > 0
      ? { kind: "rect", x: s.x, y: s.y, w: s.w, h: s.h } : null;
  }
  if (s.kind === "circle") {
    return [s.cx, s.cy, s.r].every(isNum) && s.r > 0 ? { kind: "circle", cx: s.cx, cy: s.cy, r: s.r } : null;
  }
  if (s.kind === "line" || s.kind === "part") {
    const pts = s.points;
    if (!okPoints(pts, 2) || !str(s.label_id)) return null;
    return { kind: s.kind, label_id: str(s.label_id), category: str(s.category), points: pts.map((p) => [p[0], p[1]]) };
  }
  if (s.kind === "free") { // Lasso and Polygon: always a closed outline
    const pts = s.points;
    if (s.closed !== true || !okPoints(pts, 3)) return null;
    return { kind: "free", closed: true, points: pts.map((p) => [p[0], p[1]]) };
  }
  return null;
}

class ReviewLog {
  constructor(file) {
    this.file = file;
    this.load();
  }

  /** Rebuild the marks from the log; a line that cannot be applied is skipped with a warning. */
  load() {
    this.marks = new Map();
    this.warnings = [];
    let text = "";
    try { text = fs.readFileSync(this.file, "utf8"); } catch (e) { if (e.code !== "ENOENT") this.warn(`cannot read: ${e.message}`); return; }
    const label = path.basename(this.file);
    text.split("\n").forEach((raw, k) => {
      if (!raw.trim()) return;
      let line;
      try { line = JSON.parse(raw); } catch (e) { this.warn(`${label}:${k + 1}: skipped (not JSON)`); return; }
      const bad = !line || typeof line !== "object" || !str(line.id) || !str(line.mark) || !str(line.t) || typeof line.pc !== "string"
        ? { error: "missing id, mark, t or pc" } : this.check(line);
      if (bad) { this.warn(`${label}:${k + 1}: skipped (${bad.error})`); return; }
      this.apply(line);
    });
  }

  warn(w) { if (this.warnings.length < MAX_WARN) this.warnings.push(w); }

  /** null when ``line`` can be applied to the current marks, else {code, error}. */
  check(line) {
    if (!TYPES.has(line.type)) return { code: 400, error: "unknown action" };
    const name = str(line.name);
    if (!name || name.length > MAX_NAME) return { code: 400, error: `name is required (at most ${MAX_NAME} characters)` };
    if (line.text !== undefined && (typeof line.text !== "string" || line.text.length > MAX_TEXT)) {
      return { code: 400, error: `text is at most ${MAX_TEXT} characters` };
    }
    if (line.type === "create") {
      if (!str(line.project) || !str(line.frame)) return { code: 400, error: "project and frame are required" };
      const note = str(line.note);
      if (!note || note.length > MAX_TEXT) return { code: 400, error: `note is required (at most ${MAX_TEXT} characters)` };
      if (!cleanShape(line.shape)) return { code: 400, error: "not a valid mark shape (a line, or a lasso / polygon outline)" };
      if (this.marks.has(line.mark)) return { code: 400, error: "mark already exists" };
      return null;
    }
    const m = this.marks.get(line.mark);
    if (!m) return { code: 404, error: "no such mark" };
    if (line.type === "reply" && !str(line.text)) return { code: 400, error: "reply text is required" };
    if (line.type === "status") {
      if (line.to !== "open" && line.to !== "fixed") return { code: 400, error: "status must be open or fixed" };
      if (line.to === m.status) return { code: 400, error: `mark is already ${m.status}` };
    }
    if (line.type === "delete" && m.deleted) return { code: 400, error: "mark is already deleted" };
    if (line.type === "restore" && !m.deleted) return { code: 400, error: "mark is not deleted" };
    return null;
  }

  /** Apply a checked line to the marks; returns the mark. */
  apply(line) {
    const name = str(line.name), text = line.text !== undefined ? str(line.text) : undefined;
    if (line.type === "create") {
      const m = { id: line.mark, project: str(line.project), frame: str(line.frame), shape: cleanShape(line.shape),
        note: str(line.note), author: name, created: line.t, pc: line.pc, status: "open", deleted: false,
        replies: [], history: [{ type: "create", name, t: line.t, pc: line.pc }] };
      this.marks.set(m.id, m);
      return m;
    }
    const m = this.marks.get(line.mark);
    const h = { type: line.type, name, t: line.t, pc: line.pc };
    if (line.type === "status") { h.to = line.to; m.status = line.to; }
    if (text) h.text = text;
    if (line.type === "reply") m.replies.push({ name, t: line.t, pc: line.pc, text });
    if (line.type === "delete") m.deleted = true;
    if (line.type === "restore") m.deleted = false;
    m.history.push(h);
    return m;
  }

  /** Check, write one line at the end of the log, apply. {code: 200, mark} or {code, error}. */
  append(input, { pc, now }) {
    const t = (now || new Date()).toISOString();
    const a = input && typeof input === "object" ? input : {};
    const line = { id: crypto.randomUUID(), mark: a.type === "create" ? crypto.randomUUID() : str(a.mark), type: a.type,
      t, pc: String(pc || ""), name: str(a.name) };
    const m = a.type !== "create" ? this.marks.get(line.mark) : null;
    line.project = m ? m.project : str(a.project);
    line.frame = m ? m.frame : str(a.frame);
    if (a.type === "create") { line.note = str(a.note); line.shape = cleanShape(a.shape) || a.shape; }
    if (a.type === "status") line.to = a.to;
    if (a.text !== undefined) line.text = typeof a.text === "string" ? a.text.trim() : a.text;
    const bad = this.check(line);
    if (bad) return bad;
    if (line.text === "") delete line.text;
    this.write(line, t);
    return { code: 200, mark: this.apply(line) };
  }

  write(line, t) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    let size = 0;
    try { size = fs.statSync(this.file).size; } catch (e) { /* new file */ }
    let lead = "";
    if (size > 0) {
      const bak = `${this.file}.bak-${t.slice(0, 10).replace(/-/g, "")}`;
      if (!fs.existsSync(bak)) fs.copyFileSync(this.file, bak);
      // a cut-off last line (no newline) must not swallow this one
      const fd = fs.openSync(this.file, "r"), b = Buffer.alloc(1);
      fs.readSync(fd, b, 0, 1, size - 1); fs.closeSync(fd);
      if (b[0] !== 0x0a) lead = "\n";
    }
    fs.appendFileSync(this.file, lead + JSON.stringify(line) + "\n", "utf8");
  }

  /** Every mark of a project, deleted ones included, in creation order. */
  marksFor(project) {
    return [...this.marks.values()].filter((m) => m.project === project);
  }
}

module.exports = { ReviewLog, cleanShape };
