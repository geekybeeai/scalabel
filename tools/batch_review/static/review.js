"use strict";
// Review marks on the Batch Review page: tools (Line, Lasso, Polygon; none = move the image), drawing the
// marks (older Part / Rect / Circle / Free marks are still shown), the new-mark form, the comments panel with replies, Open / Fixed and delete / restore,
// and "Only marked images". Loaded before app.js; uses its $, S, esc, api, post, toast, draw,
// go, hitTest, paneSize, applyView, copyText, lsGet, lsSet at run time.
const R = {
  tool: "pan", marks: [], batchId: null, warnings: [], selected: null, open: null,
  drawing: null, // a Lasso stroke being drawn {tool, pts, sx, sy}
  poly: null, // Polygon being clicked {pts, hover}
  draft: null, // a finished shape waiting for its form
  down: null, // pointer-down screen position, to tell a click from a drag
  action: null, // open action form {id, type, to}
  pendingZoom: null,
  hoverId: null, // the comments-panel entry under the mouse: its mark is highlighted on the image
  pinned: null, // a mark clicked on the image: listed even when the filter would hide it, until the filter changes
};
const KIND_ICON = { rect: "▭", circle: "◯", line: "⌇", part: "⌇½", free: "✎" };
const KIND_NAME = { rect: "Rectangle", circle: "Circle", line: "Whole line", part: "Part of a line", free: "Freehand outline" };
const kindIcon = (sh) => KIND_ICON[sh.kind];
const kindName = (sh) => KIND_NAME[sh.kind];
const r1 = (v) => Math.round(v * 10) / 10;

// ---------- marks of the batch ----------
R.visible = (m) => !m.deleted || $("#showDeleted").checked;
R.matches = (m) => { const f = $("#mFilter").value; return R.visible(m) && (f === "all" || m.status === f); };
R.forFrame = (name) => R.marks.filter((m) => m.frame === name && R.visible(m));
R.byId = (id) => R.marks.find((m) => m.id === id) || null;

R.load = async function (batchId) {
  if (R.batchId !== batchId) { R.marks = []; R.selected = null; R.open = null; R.action = null; R.pinned = null; }
  R.batchId = batchId;
  let d;
  try { d = await api(`/api/marks?id=${encodeURIComponent(batchId)}`); }
  catch (e) { toast("Cannot read review marks: " + e.message); return; }
  if (R.batchId !== batchId) return; // another batch was opened meanwhile
  R.marks = Geom.orderMarks(d.marks);
  R.warnings = d.warnings || [];
  R.labelsKnown = d.labels_known !== false; // false: Scalabel unreachable, so "not in this project" is unknown
  if (R.selected && !R.byId(R.selected)) R.selected = null;
  R.changed();
};
R.changed = function () { draw(); R.renderPanel(); updateNav(); };

R.select = function (id, expand) {
  R.selected = id;
  if (expand) R.open = id;
  R.action = null;
  R.changed();
  const el = document.querySelector(`#mList .mk[data-id="${CSS.escape(id || "")}"]`);
  if (el) el.scrollIntoView({ block: "nearest" });
};

// ---------- tools ----------
/** Turn a tool on; the tool already on (or "pan") turns marking off: dragging moves the image. */
R.setTool = function (t) {
  R.tool = t === R.tool ? "pan" : t; R.drawing = null; R.poly = null;
  t = R.tool;
  for (const b of document.querySelectorAll("[data-tool]")) b.classList.toggle("on", b.dataset.tool === t);
  $("#panes").classList.toggle("marking", t !== "pan");
  draw();
};
/** One line over the images saying what the active tool does and how to stop (shown while a tool is on). */
R.updateHint = function () {
  const el = $("#toolHint");
  let h = "";
  if (R.tool === "line") h = "<b>Line</b>: click a line to mark the whole line";
  else if (R.tool === "lasso") h = "<b>Lasso</b>: hold the button and draw around the area; it closes when you let go";
  else if (R.tool === "poly") {
    const n = R.poly ? R.poly.pts.length : 0;
    h = !n ? "<b>Polygon</b>: click to place points around the area (drag moves the image)"
      : n < 3 ? `<b>Polygon</b>: ${n} point${n > 1 ? "s" : ""}, keep clicking (at least 3) <span class="k">· Backspace removes the last</span>`
        : `<b>Polygon</b>: ${n} points. Click the first point, double-click or press Enter to close <span class="k">· Backspace removes the last</span>`;
  }
  if (h) h += ` <span class="k">· Esc ${R.poly ? "cancels" : "stops marking"}</span>`;
  if (el.innerHTML !== h) { el.innerHTML = h; el.hidden = !h; }
};
R.frameChanged = function () { R.drawing = null; R.poly = null; if (R.draft) R.closeForm(); };
/** Pointer lost (pointercancel): drop a half-drawn shape. */
R.cancelDraw = function () { R.down = null; if (R.drawing) { R.drawing = null; draw(); } };
R.afterImage = function () {
  R.renderPanel(); // the "(shown)" image group follows the image
  const m = R.pendingZoom;
  if (m && S.frame && m.index === S.idx) { R.pendingZoom = null; R.zoomTo(m); }
};

/** true when the picture on screen is the current frame's (not still loading the next one). */
R.ready = () => !!(S.frame && S.img && S.imgUrl === S.frame.image);

/** Pointer events from a pane, before app.js pans. true = handled here (do not pan). */
R.pointer = function (type, pane, e, p) {
  if (!R.ready()) { R.drawing = null; R.down = null; return false; } // marks belong to the image shown
  if (R.tool !== "pan" && e.isPrimary === false) return true; // a second finger must not start or bend a shape
  if (R.draft && R.tool !== "pan" && type === "down") { // the open note would be lost
    toast("Save or cancel the open note first"); $("#mfNote").focus(); return true;
  }
  R.lastPointer = { clientX: e.clientX, clientY: e.clientY }; // where the form opens when Enter finishes a polygon
  if (type === "down") R.down = { x: e.clientX, y: e.clientY };
  const click = type === "up" && R.down && Math.hypot(e.clientX - R.down.x, e.clientY - R.down.y) < 4;
  if (type === "up") R.down = null;
  if (R.tool === "lasso") {
    if (type === "down" && e.button === 0) {
      R.drawing = { pts: [p], sx: e.clientX, sy: e.clientY };
      pane.setPointerCapture(e.pointerId);
      return true;
    }
    const d = R.drawing;
    if (!d) return false;
    if (type === "move") {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) >= 2) { d.pts.push(p); d.sx = e.clientX; d.sy = e.clientY; draw(); }
      return true;
    }
    if (type === "up") { d.pts.push(p); R.drawing = null; R.finishStroke(d, e); return true; }
    return false;
  }
  if (R.tool === "poly") { // a click places a point; a drag still moves the image
    if (type === "move" && R.poly) { R.poly.hover = p; draw(); }
    if (type === "up" && click) R.polyClick(p, e);
    return false;
  }
  if (!click) return false;
  if (R.tool === "line") { R.pickLine(p, e); return false; }
  const m = R.hitMark(p);
  if (m) { R.pinned = m.id; R.select(m.id, true); if ($("#comments").hidden) R.toggleComments(true); } // show its note
  return false;
};

R.pickLine = function (p, e) {
  const h = hitTest(p[0], p[1]);
  if (!h) { toast("Click on a line (lines must be shown)"); return; }
  const pts = Geom.flattenPoly(h.poly).map((q) => [r1(q[0]), r1(q[1])]);
  R.openForm({ kind: "line", label_id: h.id, category: h.cat, points: pts }, e);
};

/** The visible mark of this image under image point p; the smallest one when marks overlap,
 *  so a mark drawn inside a bigger one can still be picked. */
R.hitMark = function (p) {
  if (!S.frame || !$("#showMarks").checked) return null;
  const tol = 6 / S.view.s;
  let best = null, bestArea = Infinity;
  for (const m of R.forFrame(S.frame.name)) {
    const sh = m.shape, line = sh.kind === "line" || sh.kind === "part";
    if (!Geom.hit(sh, p, line ? tol + 5 / S.view.s : tol)) continue;
    const b = Geom.bounds(sh), area = line ? 0 : b.w * b.h;
    if (area <= bestArea) { best = m; bestArea = area; }
  }
  return best;
};

// ---------- Lasso and Polygon (closed outlines) ----------
const roundPts = (pts) => pts.map((q) => [r1(q[0]), r1(q[1])]).filter((q, i, a) => !i || q[0] !== a[i - 1][0] || q[1] !== a[i - 1][1]);
/** The outline a freehand stroke stands for (always closed), or null when it is too small. */
function strokeShape(d, s) {
  const pts = roundPts(Geom.simplify(d.pts, 0.5 / s));
  if (pts.length < 3 || Geom.polyLength(pts) * s < 5) return null;
  return { kind: "free", closed: true, points: pts };
}
R.finishStroke = function (d, e) {
  const sh = strokeShape(d, S.view.s);
  if (!sh) { toast("Draw around the area: hold the button and go round it"); draw(); return; }
  R.openForm(sh, e, "Lasso");
};
R.polyClick = function (p, e) {
  const s = S.view.s;
  if (!R.poly) { R.poly = { pts: [p], hover: p }; draw(); return; }
  const pts = R.poly.pts, first = pts[0], last = pts[pts.length - 1];
  if (pts.length >= 3 && Math.hypot(p[0] - first[0], p[1] - first[1]) * s <= 10) { R.polyFinish(e); return; }
  if (Math.hypot(p[0] - last[0], p[1] - last[1]) * s < 4) return; // second click of a double-click
  pts.push(p); draw();
};
/** Close the polygon (clicked the first point, double-click or Enter). Needs 3 points; fewer keep it going. */
R.polyFinish = function (e) {
  if (!R.poly) return;
  const pts = roundPts(R.poly.pts);
  if (pts.length < 3 || Geom.polyLength(pts) * S.view.s < 5) { toast("Click at least three points"); return; }
  R.poly = null;
  R.openForm({ kind: "free", closed: true, points: pts }, e || R.lastPointer, "Polygon");
};
R.polyUndo = function () {
  if (!R.poly) return false;
  R.poly.pts.pop();
  if (!R.poly.pts.length) R.poly = null;
  draw(); return true;
};
R.dblclick = function (e) { if (R.tool === "poly" && R.poly) R.polyFinish(e); };

// ---------- drawing ----------
function shapePath(sh) {
  const path = new Path2D();
  if (sh.kind === "rect") path.rect(sh.x, sh.y, sh.w, sh.h);
  else if (sh.kind === "circle") path.arc(sh.cx, sh.cy, sh.r, 0, 2 * Math.PI);
  else {
    sh.points.forEach((q, i) => (i ? path.lineTo(q[0], q[1]) : path.moveTo(q[0], q[1])));
    if (sh.kind === "free" && sh.closed) path.closePath();
  }
  return path;
}
function strokeMark(x, s, sh, look, sel) {
  const path = shapePath(sh), k = sel ? 1.8 : 1, line = sh.kind === "line" || sh.kind === "part";
  x.setLineDash([]);
  if (line && look !== "deleted") { // a light band along the marked line
    x.strokeStyle = look === "open" ? "rgba(255,255,255,.35)" : "rgba(160,160,160,.3)";
    x.lineWidth = 12 * k / s; x.stroke(path);
  }
  if (!line && look !== "deleted") { // a light fill shows the area an outline covers
    x.fillStyle = sel ? "rgba(255,255,255,.11)" : look === "open" ? "rgba(255,255,255,.05)" : "rgba(160,160,160,.04)";
    x.fill(path);
  }
  if (look === "open") {
    x.strokeStyle = "rgba(0,0,0,.8)"; x.lineWidth = 4.5 * k / s; x.stroke(path);
    x.setLineDash([8 / s, 5 / s]); x.strokeStyle = "#fff"; x.lineWidth = 2.5 * k / s; x.stroke(path);
  } else if (look === "fixed") {
    x.setLineDash([8 / s, 5 / s]); x.strokeStyle = "#9e9e9e"; x.lineWidth = 1.5 * k / s; x.stroke(path);
  } else {
    x.setLineDash([2 / s, 4 / s]); x.strokeStyle = "rgba(255,255,255,.45)"; x.lineWidth = 1.5 * k / s; x.stroke(path);
  }
  x.setLineDash([]);
}
function dot(x, s, q, r) {
  x.beginPath(); x.arc(q[0], q[1], r / s, 0, 2 * Math.PI);
  x.fillStyle = "#fff"; x.fill(); x.lineWidth = 2 / s; x.strokeStyle = "#000"; x.stroke();
}
function tag(x, s, text, px, py, sel, fixed) {
  x.font = `${(sel ? 14 : 12) / s}px system-ui, sans-serif`;
  const w = x.measureText(text).width, h = (sel ? 18 : 16) / s;
  x.fillStyle = sel ? "#fff" : fixed ? "rgba(46,125,50,.9)" : "rgba(0,0,0,.75)"; x.fillRect(px, py - h, w + 8 / s, h);
  x.fillStyle = sel ? "#000" : "#fff"; x.fillText(text, px + 4 / s, py - 4 / s);
}
R.drawMarks = function (x, s) {
  if (!R.ready()) return;
  x.save();
  x.globalAlpha = 1; x.lineCap = "round"; x.lineJoin = "round";
  for (const m of R.forFrame(S.frame.name)) {
    const sel = m.id === R.selected || m.id === R.hoverId, fixed = m.status === "fixed" && !m.deleted;
    strokeMark(x, s, m.shape, m.deleted ? "deleted" : m.status, sel);
    const b = Geom.bounds(m.shape);
    tag(x, s, m.num + (fixed ? " ✓" : ""), b.x, b.y - 3 / s, sel, fixed);
  }
  if (R.draft) strokeMark(x, s, R.draft, "open", true);
  if (R.drawing && R.drawing.pts.length > 1) strokeMark(x, s, { kind: "free", closed: true, points: R.drawing.pts }, "open", false);
  if (R.poly) {
    const pts = R.poly.pts, h = R.poly.hover, first = pts[0];
    const near = pts.length >= 3 && h && Math.hypot(h[0] - first[0], h[1] - first[1]) * s <= 10;
    const sh = { kind: "free", closed: pts.length >= 3, points: near || !h ? pts : pts.concat([h]) };
    if (sh.points.length > 1) strokeMark(x, s, sh, "open", false);
    pts.forEach((q, i) => dot(x, s, q, i ? 3.5 : near ? 8 : 5));
  }
  x.restore();
};

// ---------- new-mark form ----------
R.openForm = function (shape, e, tool) {
  R.draft = shape;
  R.draftAt = { batch: S.batch.id, project: S.batch.project, frame: S.frame.name };
  const f = $("#markForm");
  f.innerHTML = `<b>New mark on image ${S.idx + 1}: ${kindName(shape)}${tool && tool !== kindName(shape) ? ` (${tool})` : ""}</b>`
    + (shape.label_id ? `<div class="muted small-text">${esc(shape.category)} · ${esc(shape.label_id)}</div>` : "")
    + `<textarea id="mfNote" rows="4" maxlength="2000" placeholder="Note: what is wrong here?"></textarea>`
    + `<input id="mfName" placeholder="Your name" maxlength="60" autocomplete="off" list="mNames">`
    + `<div class="row"><button id="mfSave" type="button" class="primary">Save mark</button><button id="mfCancel" type="button">Cancel</button>`
    + `<span class="muted small-text">Ctrl+Enter to save, Esc to cancel</span></div>`;
  f.hidden = false;
  const w = f.offsetWidth, h = f.offsetHeight;
  f.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, e.clientX + 12)) + "px";
  f.style.top = Math.max(4, Math.min(window.innerHeight - h - 4, e.clientY + 12)) + "px";
  $("#mfNote").focus(); // the note first, the name at the bottom
  $("#mfName").onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); R.saveForm(); } else if (ev.key === "Escape") R.closeForm(); };
  $("#mfNote").onkeydown = (ev) => {
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); R.saveForm(); } else if (ev.key === "Escape") R.closeForm();
  };
  $("#mfSave").onclick = R.saveForm;
  $("#mfCancel").onclick = R.closeForm;
  draw();
};
R.closeForm = function () { R.draft = null; R.draftAt = null; $("#markForm").hidden = true; $("#markForm").innerHTML = ""; draw(); };
R.saveForm = async function () {
  if (R.saving || !R.draft) return; // a second click while saving must not add a second mark
  const name = $("#mfName").value.trim(), note = $("#mfNote").value.trim();
  if (!name) { toast("Type your name"); $("#mfName").focus(); return; }
  if (!note) { toast("Type a note"); $("#mfNote").focus(); return; }
  const at = R.draftAt;
  R.saving = true; $("#mfSave").disabled = true;
  let r;
  try {
    r = await post("/api/marks", JSON.stringify({ type: "create", project: at.project, frame: at.frame, name, note, shape: R.draft }), "application/json");
  } catch (e) { r = { code: 0, d: { error: "Not saved: " + e.message } }; }
  finally { R.saving = false; if ($("#mfSave")) $("#mfSave").disabled = false; }
  if (r.code !== 200) { toast(r.d.error || "Not saved"); return; }
  R.closeForm();
  toast("Mark saved");
  if (!S.batch || S.batch.id !== at.batch) return; // another batch was opened while saving: keep its marks
  await R.load(at.batch);
  R.select(r.d.mark.id, true);
};

// ---------- comments panel ----------
function when(t) { return new Date(t).toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); }
const TYPE_TEXT = { create: "created", reply: "replied", delete: "deleted", restore: "restored" };
function histLine(h) {
  const what = h.type === "status" ? (h.to === "fixed" ? "marked Fixed" : "reopened") : TYPE_TEXT[h.type];
  return `<div class="hl"><b>${esc(h.name)}</b> ${what} · ${esc(when(h.t))} · <span class="mono">${esc(h.pc)}</span>`
    + (h.text && h.type !== "reply" ? `<div class="tx">${esc(h.text)}</div>` : "") + `</div>`;
}
function entry(m) {
  const sel = m.id === R.selected, open = m.id === R.open;
  const tags = [];
  if (m.label_state === "changed") tags.push(`<span class="warn">line changed since marked</span>`);
  if (m.label_state === "gone") tags.push(`<span class="warn">line no longer in Scalabel</span>`);
  if (m.index === null && R.labelsKnown !== false) tags.push(`<span class="warn">image not in this project</span>`);
  if (m.deleted) tags.push(`<span class="del">deleted</span>`);
  let h = `<div class="mk ${m.status}${sel ? " sel" : ""}${m.deleted ? " gone" : ""}" data-id="${esc(m.id)}">`
    + `<div class="mh"><b>${esc(m.num)}</b> <span class="ic" title="${kindName(m.shape)}">${kindIcon(m.shape)}</span> `
    + `<span class="nt">${esc(m.note.split("\n")[0])}</span></div>`
    + `<div class="mm">${esc(m.author)} · ${esc(when(m.created))} · <span class="st ${m.status}">${m.status === "fixed" ? "Fixed" : "Open"}</span>`
    + (m.replies.length ? ` · ${m.replies.length} repl${m.replies.length > 1 ? "ies" : "y"}` : "") + `</div>`;
  if (m.shape.label_id) {
    h += `<div class="mm"><span class="lid copyable" data-copy="${esc(m.shape.label_id)}" title="Label id, click to copy">`
      + `${esc(m.shape.category)} · ${esc(m.shape.label_id)}</span></div>`;
  }
  if (tags.length) h += `<div class="mm">${tags.join(" ")}</div>`;
  if (open) {
    h += `<div class="det"><div class="tx">${esc(m.note)}</div>`;
    for (const r of m.replies) h += `<div class="rp"><b>${esc(r.name)}</b> · ${esc(when(r.t))}<div class="tx">${esc(r.text)}</div></div>`;
    h += `<div class="acts"><button type="button" data-act="reply">Reply</button>`
      + (m.status === "open" ? `<button type="button" data-act="status" data-to="fixed">Mark Fixed</button>`
        : `<button type="button" data-act="status" data-to="open">Reopen</button>`)
      + (m.deleted ? `<button type="button" data-act="restore">Restore</button>` : `<button type="button" data-act="delete" class="danger">Delete</button>`)
      + `</div>`;
    if (R.action && R.action.id === m.id) {
      const a = R.action, need = a.type === "reply";
      const go = { reply: "Send reply", delete: "Delete mark", restore: "Restore mark" }[a.type] || (a.to === "fixed" ? "Mark Fixed" : "Reopen");
      const title = a.type === "reply" ? "Reply" : a.type === "status" ? (a.to === "fixed" ? "Mark Fixed" : "Reopen") : a.type === "delete" ? "Delete" : "Restore";
      h += `<div class="af"><b>${title}</b>`
        + `<textarea id="afText" rows="3" maxlength="2000" placeholder="${need ? "Write a reply" : "Add a comment (optional)"}"></textarea>`
        + `<input id="afName" placeholder="Your name" maxlength="60" autocomplete="off" list="mNames">`
        + `<div class="row"><button type="button" data-act="save" class="primary">${go}</button><button type="button" data-act="cancel">Cancel</button></div></div>`;
    }
    h += `<details><summary>History (${m.history.length})</summary>${m.history.map(histLine).join("")}</details></div>`;
  }
  return h + `</div>`;
}
R.renderPanel = function () {
  const f = $("#mFilter").value, live = R.marks.filter(R.visible);
  const count = { open: live.filter((m) => m.status === "open").length, fixed: live.filter((m) => m.status === "fixed").length, all: live.length };
  for (const b of document.querySelectorAll("#mSeg [data-f]")) {
    b.classList.toggle("on", b.dataset.f === f); b.querySelector("span").textContent = count[b.dataset.f];
  }
  const open = R.marks.filter((m) => !m.deleted && m.status === "open").length;
  $("#mBadge").textContent = open; $("#mBadge").hidden = !open;
  const nImg = new Set(R.marks.filter((m) => m.index !== null && R.matches(m)).map((m) => m.index)).size;
  $("#markedCount").textContent = nImg ? `(${nImg})` : "";
  $("#mCount").textContent = R.warnings.length ? `⚠ ${R.warnings.length}` : "";
  $("#mCount").title = R.warnings.join("\n");
  const names = [...new Set(R.marks.flatMap((m) => m.history.map((h) => h.name)))].sort();
  $("#mNames").innerHTML = names.map((n) => `<option value="${esc(n)}">`).join("");
  const list = R.marks.filter((m) => R.matches(m) || (m.id === R.pinned && R.visible(m))); // a mark clicked on the image is always listed
  // typed text is kept across a redraw only for the same action on the same mark
  const key = R.action ? `${R.action.id}|${R.action.type}|${R.action.to || ""}` : null, same = key && key === R.formKey;
  const keepName = same && $("#afName") ? $("#afName").value : "", keepText = same && $("#afText") ? $("#afText").value : "";
  let html = "", lastIdx;
  for (const m of list) { // grouped by image, in image order
    if (m.index !== lastIdx) {
      lastIdx = m.index;
      const fr = m.index === null || !S.batch ? null : S.batch.frames[m.index];
      html += m.index === null ? `<div class="ig"><b>Not in this project</b></div>`
        : `<div class="ig${S.frame && m.index === S.idx ? " cur" : ""}" data-go="${m.index}" title="Go to this image">`
          + `<b>Image ${m.index + 1}</b><span class="fn">${esc(fr ? fr.short : "")}</span></div>`;
    }
    html += entry(m);
  }
  $("#mList").innerHTML = html || `<div class="mempty">${!R.marks.length
    ? "No review marks in this batch yet.<br>To mark a problem, pick <b>Line</b>, <b>Lasso</b> or <b>Poly</b> above the images."
    : `No ${f === "all" ? "" : f + " "}marks to list.${f === "open" ? " Everything here is fixed." : ""}`}</div>`;
  if ($("#afName")) { $("#afName").value = keepName; $("#afText").value = keepText; }
  R.formKey = $("#afName") ? key : null;
};
R.zoomTo = function (m) {
  const b = Geom.bounds(m.shape), [pw, ph] = paneSize();
  const bw = Math.max(b.w, 40), bh = Math.max(b.h, 40);
  const s = Math.min(pw * 0.7 / bw, ph * 0.7 / bh, 40);
  S.view = { s, tx: pw / 2 - (b.x + b.w / 2) * s, ty: ph / 2 - (b.y + b.h / 2) * s };
  applyView();
};
R.focus = async function (m) {
  R.select(m.id, true);
  if (m.index === null) { toast("This image is not in the project any more"); return; }
  R.pendingZoom = m;
  if (S.idx !== m.index) await go(m.index);
  if (S.img && S.imgUrl === S.frame.image) R.afterImage(); // same image: no load to wait for
};
R.panelClick = async function (e) {
  const g = e.target.closest("[data-go]");
  if (g) { go(+g.dataset.go); return; }
  const card = e.target.closest(".mk");
  if (!card) return;
  const m = R.byId(card.dataset.id);
  if (!m) return;
  const cp = e.target.closest("[data-copy]");
  if (cp) { copyText(cp.dataset.copy, "label id"); return; }
  const b = e.target.closest("[data-act]");
  if (!b) { if (!e.target.closest(".det")) R.focus(m); return; }
  const act = b.dataset.act;
  if (act === "cancel") { R.action = null; R.renderPanel(); return; }
  if (act !== "save") {
    R.action = { id: m.id, type: act, to: b.dataset.to };
    R.renderPanel();
    if ($("#afText")) $("#afText").focus(); // the comment first, the name at the bottom
    return;
  }
  if (R.saving) return; // one save at a time
  const a = R.action, name = $("#afName").value.trim(), text = $("#afText").value.trim();
  if (!name) { toast("Type your name"); $("#afName").focus(); return; }
  if (a.type === "reply" && !text) { toast("Type the reply"); $("#afText").focus(); return; }
  const body = { type: a.type, mark: m.id, name };
  if (text) body.text = text;
  if (a.type === "status") body.to = a.to;
  R.saving = true; b.disabled = true;
  let r;
  try { r = await post("/api/marks", JSON.stringify(body), "application/json"); }
  catch (e) { r = { code: 0, d: { error: "Not saved: " + e.message } }; }
  finally { R.saving = false; b.disabled = false; }
  if (r.code !== 200) { // e.g. someone else already marked it Fixed: show the mark as it is now
    toast(r.d.error || "Not saved");
    if (r.code >= 400 && r.code < 500) { R.action = null; await R.load(S.batch.id); }
    return;
  }
  R.action = null;
  await R.load(S.batch.id);
  toast("Saved");
};

// ---------- only marked images ----------
/** Sorted image indexes with a mark matching the panel filter, or null when not filtering. */
R.navTargets = function () {
  if (!$("#onlyMarked").checked) return null;
  return [...new Set(R.marks.filter((m) => m.index !== null && R.matches(m)).map((m) => m.index))].sort((a, b) => a - b);
};

R.toggleComments = function (show) {
  const on = show === undefined ? $("#comments").hidden : show;
  $("#comments").hidden = !on;
  $("#commentsBtn").classList.toggle("on", on);
  lsSet("comments", on);
  requestAnimationFrame(relayout);
};

R.init = function () {
  for (const id of ["#showMarks", "#onlyMarked", "#showDeleted"]) {
    const v = lsGet(id, null);
    if (v !== null) $(id).checked = v;
    $(id).addEventListener("change", () => { lsSet(id, $(id).checked); R.changed(); });
  }
  { const v = lsGet("mFilter", null); if (v) $("#mFilter").value = v; }
  $("#mFilter").onchange = () => { lsSet("mFilter", $("#mFilter").value); R.pinned = null; R.changed(); };
  for (const b of document.querySelectorAll("#mSeg [data-f]")) b.onclick = () => { $("#mFilter").value = b.dataset.f; $("#mFilter").onchange(); };
  $("#mList").addEventListener("mouseover", (e) => { // the entry under the mouse highlights its mark on the image
    const c = e.target.closest(".mk"), id = c ? c.dataset.id : null;
    if (id !== R.hoverId) { R.hoverId = id; draw(); }
  });
  $("#mList").addEventListener("mouseleave", () => { if (R.hoverId) { R.hoverId = null; draw(); } });
  for (const b of document.querySelectorAll("[data-tool]")) b.onclick = () => R.setTool(b.dataset.tool);
  $("#commentsBtn").onclick = () => R.toggleComments();
  $("#mList").onclick = R.panelClick;
  $("#mList").addEventListener("keydown", (e) => { // action form: Enter in name / Ctrl+Enter saves, Esc cancels
    if (!e.target.closest(".af")) return;
    const save = document.querySelector('#mList .af [data-act="save"]');
    if (e.key === "Escape") { R.action = null; R.renderPanel(); }
    else if (e.key === "Enter" && (e.target.id === "afName" || e.ctrlKey || e.metaKey)) { e.preventDefault(); if (save) save.click(); }
  });
  if (lsGet("comments", false)) R.toggleComments(true);
  window.addEventListener("focus", () => { if (S.batch && !R.saving) R.load(S.batch.id); }); // others' changes
  R.setTool("pan");
};
