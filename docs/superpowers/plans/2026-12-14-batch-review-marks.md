# Batch Review: Recording Reviews — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let anyone on the network mark lines, parts of lines, rectangles and circles on Batch Review (8687) images, with named notes, replies, Open/Fixed state and full history, stored in an add-only log.

**Architecture:** A shared pure geometry module (`static/geom.js`, loaded by the page and `require`d by the server) flattens Scalabel curves and slices lines. A server module (`reviews.js`) appends actions to `reviews/reviews.jsonl` and replays them into marks. `server.js` gets mark routes, an image pass-through and host-aware Scalabel links. The page gets a new `static/review.js` (tools, drawing, forms, comments panel) hooked into `app.js`.

**Tech Stack:** Node 16+ built-ins only (`fs`, `http`, `crypto`), plain browser JS + canvas, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-14-batch-review-marks-design.md`

## Global Constraints

- Node 16+ built-in modules only; no `npm install`, no database.
- Nothing is ever written to Scalabel, `local-data/scalabel`, or any export JSON.
- `reviews.jsonl` is only ever appended to; never rewritten or truncated. Daily copy `reviews.jsonl.bak-<YYYYMMDD>` before the first append of a day.
- Every action line carries `id`, `mark`, `type`, `t` (server ISO time), `pc` (client address), `name`, `project`, `frame`.
- `name` required, trimmed, 1–60 chars. `note` required, 1–2000 chars. Reply `text` required 1–2000; other actions' `text` optional ≤ 2000.
- Status values exactly `"open"` / `"fixed"`. Action types exactly `create`, `reply`, `status`, `delete`, `restore`.
- Shape kinds exactly `rect {x,y,w,h}`, `circle {cx,cy,r}`, `line {label_id, category, points}`, `part {label_id, category, points}`; image-pixel coordinates.
- Write requests require header `X-Batch-Review: 1` (existing rule).
- The name is typed in each form every time; the page never remembers it.
- Mark look: Open = white dashed with dark edge; Fixed = grey, thinner; Deleted = faint dotted (only with Show deleted); selected = thicker + number.
- Commits on branch `feat-annotation-qa` only, never push. Never stage `.gitignore` (repo root), `CLAUDE.md`, `.claude/`, `.superpowers/`, `local-data/`, `scalabel/tools/*`. End commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Before exploring code beyond the files named in a task, run `graphify query "<question>"` from the repo root; after code changes run `graphify update .`.

## Review Focus

1. Two browsers save on the same mark in the same second → both lines in the log, both in history, last one sets state (Task 2 test `concurrent actions both kept`).
2. A log with a half-written last line (power cut) or a hand-edited bad line → rest loads, warning given (Task 2 test `bad lines skipped`).
3. A frame renamed/removed from the project after marks were made → marks still listed, `index: null`, sorted last, no crash (Task 3 test `mark on a frame not in the export`).
4. A browser on another PC (Host `10.0.0.5:8687`) → images come through 8687 and the Scalabel link uses `10.0.0.5:8686` (Task 3 test `links and images use the request host`).
5. A label with Bezier curves, then edited in Scalabel → its line mark reads `changed`, deleted → `gone`, untouched → `same` (Task 3 test `label_state`).

---

### Task 1: Shared geometry (`static/geom.js`)

**Files:**
- Create: `tools/batch_review/static/geom.js`
- Create: `tools/batch_review/tests/geom.test.js`

**Interfaces:**
- Produces (global `Geom` in the browser, `module.exports` in Node — end the file with `if (typeof module !== "undefined") module.exports = Geom;`):
  - `flattenPoly(poly: {vertices:[[x,y]], types:string, closed:bool}) -> [[x,y]]` — same segment rule as `pathD` in `app.js` (`types[i]==="C"` → cubic with controls `v[i]`,`v[i+1]` to `v[i+2]`, indexes mod n); each cubic sampled into 16 straight pieces; closed → first point appended at the end.
  - `polyLength(pts) -> number`
  - `project(pts, [x,y]) -> {s, dist, point:[x,y]}` — `s` = distance along the line to the nearest point.
  - `slice(pts, s0, s1) -> [[x,y]]` — the stretch between `min(s0,s1)` and `max(s0,s1)`, endpoints interpolated.
  - `bounds(shape) -> {x, y, w, h}` for all four kinds.
  - `labelState(shape, label|null) -> "same"|"changed"|"gone"` — `gone` if label null; `same` if every stored point is within 1 px of some flattened poly of the label and (for `line` only) that poly's length differs from the stored one by ≤ 2 px; else `changed`.
  - `orderMarks(marks:[{index, shape, created}]) -> marks` sorted by `index` (null last), then `bounds.y`, then `bounds.x`, then `created`; also sets `m.num = "#<index+1>.<k>"` (k from 1 within an image; `"#?.<k>"` when index null).

- [ ] **Step 1: Write the failing tests** in `tests/geom.test.js`:

```js
const G = require("../static/geom.js");
test("flattenPoly: straight L segments unchanged", () => {
  assert.deepEqual(G.flattenPoly({ vertices: [[0,0],[10,0],[10,10]], types: "LLL", closed: false }), [[0,0],[10,0],[10,10]]);
});
test("flattenPoly: one cubic -> 17 points ending at the end vertex", () => {
  const p = G.flattenPoly({ vertices: [[0,0],[0,10],[10,10],[10,0]], types: "LCCL", closed: false });
  assert.equal(p.length, 17); assert.deepEqual(p[16], [10,0]);
});
test("flattenPoly: closed appends first point", () => {
  const p = G.flattenPoly({ vertices: [[0,0],[10,0],[10,10]], types: "LLL", closed: true });
  assert.deepEqual(p[p.length - 1], [0,0]);
});
test("project and slice", () => {
  const pts = [[0,0],[10,0],[10,10]];
  const a = G.project(pts, [4, 3]); assert.equal(a.s, 4); assert.equal(a.dist, 3);
  assert.deepEqual(G.slice(pts, 15, 4), [[4,0],[10,0],[10,5]]);
});
test("bounds of each kind", () => {
  assert.deepEqual(G.bounds({ kind: "circle", cx: 5, cy: 5, r: 2 }), { x: 3, y: 3, w: 4, h: 4 });
  assert.deepEqual(G.bounds({ kind: "part", points: [[1,9],[4,2]] }), { x: 1, y: 2, w: 3, h: 7 });
});
test("labelState same / changed / gone", () => {
  const poly = { vertices: [[0,0],[10,0]], types: "LL", closed: false };
  const shape = { kind: "line", points: [[0,0],[10,0]] };
  assert.equal(G.labelState(shape, { poly2d: [poly] }), "same");
  assert.equal(G.labelState(shape, { poly2d: [{ ...poly, vertices: [[0,0],[10,5]] }] }), "changed");
  assert.equal(G.labelState(shape, { poly2d: [{ ...poly, vertices: [[0,0],[20,0]] }] }), "changed"); // longer
  assert.equal(G.labelState({ kind: "part", points: [[2,0],[5,0]] }, { poly2d: [{ ...poly, vertices: [[0,0],[20,0]] }] }), "same");
  assert.equal(G.labelState(shape, null), "gone");
});
test("orderMarks: image, then top, then left; numbering", () => {
  const r = (y, x) => ({ kind: "rect", x, y, w: 1, h: 1 });
  const ms = G.orderMarks([{ index: 1, shape: r(5, 0) }, { index: 0, shape: r(9, 0) }, { index: 1, shape: r(2, 7) }, { index: null, shape: r(0, 0) }]);
  assert.deepEqual(ms.map((m) => m.num), ["#1.1", "#2.1", "#2.2", "#?.1"]);
});
```

- [ ] **Step 2:** Run `node --test tools/batch_review/tests/geom.test.js` → FAIL (cannot find module).
- [ ] **Step 3:** Implement `static/geom.js` (no DOM use; `"use strict"`; `var Geom = {...}` so it is a global when loaded by `<script>`).
- [ ] **Step 4:** Run the same command → all PASS.
- [ ] **Step 5: Commit** `git add tools/batch_review/static/geom.js tools/batch_review/tests/geom.test.js` — message `feat(batch-review): shared geometry for review marks`.

---

### Task 2: Review log (`reviews.js`)

**Files:**
- Create: `tools/batch_review/reviews.js`
- Create: `tools/batch_review/tests/reviews.test.js`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `class ReviewLog { constructor(file: string) }` — calls `load()`.
  - `load() -> void` — replays the file into `this.marks: Map<markId, Mark>`, sets `this.warnings: string[]` (`"reviews.jsonl:<line>: skipped (<reason>)"`, at most 20 kept). Missing file = empty, no warning.
  - `append(input, {pc, now?: Date}) -> {code: 200, mark: Mark} | {code: 400|404, error: string}` — validates, fills `id` (`crypto.randomUUID()`), `t` (`now.toISOString()`), `pc`, and for `create` the new `mark` id; daily backup; one `fs.appendFileSync(file, JSON.stringify(line) + "\n")`; applies it to memory. Creates the folder if missing.
  - `marksFor(project: string) -> Mark[]` (deleted included).
  - `Mark = {id, project, frame, shape, note, author, created, pc, status:"open"|"fixed", deleted:boolean, replies:[{name,t,pc,text}], history:[{type,name,t,pc,text?,to?}]}` — `history` holds every applied action including `create`, in file order.
  - Input shapes: `create {type, project, frame, name, note, shape}`; `reply {type, mark, name, text}`; `status {type, mark, name, to, text?}`; `delete|restore {type, mark, name, text?}`. For non-create, `project`/`frame` are copied from the mark into the stored line.
  - Validation errors (400): bad/missing type, name, note, reply text, `to`, text > 2000, shape not one of the four kinds or with non-finite numbers / fewer than 2 points / `r`,`w`,`h` ≤ 0. Unknown mark → 404. `delete` of a deleted mark or `restore` of a live one → 400. `status` to the current state → 400.

- [ ] **Step 1: Write the failing tests** in `tests/reviews.test.js` (temp dir per test):

```js
const { ReviewLog } = require("../reviews.js");
const rect = { kind: "rect", x: 1, y: 2, w: 3, h: 4 };
const mk = (log, extra) => log.append({ type: "create", project: "p", frame: "items/a/1.png", name: " Ann ", note: "gap", shape: rect, ...extra }, { pc: "10.0.0.7" });

test("create, reply, fixed, reopen, delete, restore -> state and history", () => {
  const log = new ReviewLog(path.join(tmp(), "reviews", "reviews.jsonl"));
  const m = mk(log).mark;
  assert.equal(m.author, "Ann"); assert.equal(m.status, "open"); assert.equal(m.pc, "10.0.0.7");
  log.append({ type: "reply", mark: m.id, name: "Bo", text: "fixed, check" }, { pc: "10.0.0.8" });
  log.append({ type: "status", mark: m.id, name: "Bo", to: "fixed" }, { pc: "10.0.0.8" });
  log.append({ type: "status", mark: m.id, name: "Ann", to: "open", text: "still wrong" }, { pc: "10.0.0.7" });
  log.append({ type: "delete", mark: m.id, name: "Ann" }, { pc: "10.0.0.7" });
  const r = log.append({ type: "restore", mark: m.id, name: "Ann" }, { pc: "10.0.0.7" }).mark;
  assert.equal(r.status, "open"); assert.equal(r.deleted, false); assert.equal(r.replies.length, 1);
  assert.deepEqual(r.history.map((h) => h.type + (h.to ? ":" + h.to : "")), ["create", "reply", "status:fixed", "status:open", "delete", "restore"]);
  assert.equal(r.history[3].pc, "10.0.0.7"); assert.equal(r.history[3].text, "still wrong");
});
test("replayed after restart, file only grows", () => { /* append 3 actions; size grows each time; new ReviewLog(same file).marksFor("p") deepEquals the first */ });
test("concurrent actions both kept", () => { /* two status/reply actions with the same `now`; both in history; file has both lines */ });
test("bad lines skipped", () => { /* file = valid create line + "{not json" + reply line for unknown mark + half line without newline; load -> 1 mark, 3 warnings matching /skipped/ */ });
test("validation", () => {
  const log = new ReviewLog(path.join(tmp(), "r.jsonl"));
  assert.equal(mk(log, { name: "  " }).code, 400);
  assert.equal(mk(log, { note: "" }).code, 400);
  assert.equal(mk(log, { name: "x".repeat(61) }).code, 400);
  assert.equal(mk(log, { shape: { kind: "rect", x: 1, y: 2, w: 0, h: 4 } }).code, 400);
  assert.equal(mk(log, { shape: { kind: "part", label_id: "L", category: "c", points: [[1, 1]] } }).code, 400);
  assert.equal(log.append({ type: "reply", mark: "nope", name: "a", text: "b" }, { pc: "x" }).code, 404);
  const m = mk(log).mark;
  assert.equal(log.append({ type: "status", mark: m.id, name: "a", to: "open" }, { pc: "x" }).code, 400);
  assert.equal(log.append({ type: "restore", mark: m.id, name: "a" }, { pc: "x" }).code, 400);
});
test("daily backup before first append of the day", () => { /* existing file; append with now=2026-12-14 -> reviews.jsonl.bak-20261214 equals the old content; second append same day leaves it unchanged */ });
```

Fill the commented test bodies with real assertions as described.

- [ ] **Step 2:** Run `node --test tools/batch_review/tests/reviews.test.js` → FAIL.
- [ ] **Step 3:** Implement `reviews.js`. Replay and `append` must share one `apply(line)` function, so a line that appends is applied exactly as it will be on restart. On load, a line that fails `apply` is skipped with a warning (unknown mark, duplicate create id, bad JSON).
- [ ] **Step 4:** Run → all PASS.
- [ ] **Step 5: Commit** `git add tools/batch_review/reviews.js tools/batch_review/tests/reviews.test.js` — `feat(batch-review): add-only review log`.

---

### Task 3: Server routes, network use, label checks

**Files:**
- Modify: `tools/batch_review/server.js` (`DEFAULTS`, `Store.reload`, `Store.imageUrl`, `Store.frameView`, `makeHandler`, `main`, `module.exports`)
- Modify: `tools/batch_review/config.example.json`, `tools/batch_review/config.json` (`"host": "0.0.0.0"`, add `"reviews_file": "reviews/reviews.jsonl"`)
- Modify: `tools/batch_review/.gitignore` (add `reviews/`)
- Modify: `tools/batch_review/tests/server.test.js`

**Interfaces:**
- Consumes: `ReviewLog` (Task 2); `Geom.flattenPoly`, `Geom.labelState` (Task 1, via `require("./static/geom.js")`).
- Produces (HTTP):
  - `GET /api/marks?id=<project>` → `{marks: [Mark & {index: number|null, label_state: "same"|"changed"|"gone"|null}], warnings}`; `index` = frame position in the export matched by exact frame name; `label_state` only for `line`/`part` (label found by `shape.label_id` in that frame), else null.
  - `POST /api/marks` (header `X-Batch-Review: 1`, JSON body = Task 2 input) → `ReviewLog.append` result as `{mark}` or `{error}` with its code; `pc` = `req.socket.remoteAddress` with a leading `::ffff:` removed.
  - `GET /api/find_label?id=<project>&label=<labelId>` → `{index}` of the first frame holding that label, else 404.
  - `GET /scimg?p=<frame url>` → streams the image from Scalabel (`scalabel_url + "/" + encoded path`), passing status and `Content-Type`; non-200 → 404 JSON.
  - `Store.imageUrl(f)`: when not absolute and not served from `image_root`, returns `"/scimg?" + new URLSearchParams({p: u})` (was a direct Scalabel URL).
  - `Store.frameView(project, index, reqHost?)`: the `scalabel` link uses `scalabelBase(cfg.scalabel_url, reqHost)`; new exported `scalabelBase(url, reqHost) -> string`: when `url`'s hostname is `localhost`/`127.0.0.1`/`::1` and `reqHost` is given, returns `url` with its hostname replaced by `reqHost`'s hostname (port kept from `url`); otherwise `url` unchanged.
  - `/api/reload` also calls `reviews.load()`; `/api/batches` `warnings` include `reviews.warnings`.
  - `DEFAULTS.host = "0.0.0.0"`, `DEFAULTS.reviews_file = "reviews/reviews.jsonl"` (resolved from the config folder).
  - Startup line also prints the number of marks loaded and every LAN address URL (`os.networkInterfaces()` IPv4, non-internal) when host is `0.0.0.0`.

- [ ] **Step 1: Write the failing tests** in `tests/server.test.js` (extend `fakeScalabel` export with a second frame label `L2` with a cubic, and serve `/items/a%20b/855_verification.png`):

```js
test("scalabelBase", () => {
  assert.equal(S.scalabelBase("http://localhost:8686", "10.0.0.5:8687"), "http://10.0.0.5:8686");
  assert.equal(S.scalabelBase("http://sc.lan:8686", "10.0.0.5:8687"), "http://sc.lan:8686");
  assert.equal(S.scalabelBase("http://localhost:8686", undefined), "http://localhost:8686");
});
test("links and images use the request host", async () => {
  // GET /api/frame?id=proj_a&i=0 with header Host: 10.0.0.5:<port>
  // -> f.scalabel starts "http://10.0.0.5:<scalabel port>/label?"; f.image starts "/scimg?"
  // GET f.image -> 200, body "PNG1", type image/png; GET /scimg?p=items/nope.png -> 404
});
test("marks: create via POST, list with index and label_state", async () => {
  // POST without X-Batch-Review -> 403
  // POST create line mark on items/a b/854_verification.png with points = Geom.flattenPoly(L1 poly), label_id "L1" -> 200, mark.pc set
  // POST create rect on 855 -> 200; GET /api/marks?id=proj_a -> 2 marks; indexes [0, 1]; line label_state "same", rect null
});
test("label_state", async () => {
  // change the fake export's L1 vertices, /api/reload -> "changed"; remove L1 -> "gone"
});
test("mark on a frame not in the export", async () => {
  // create on frame "items/old/999.png" -> GET /api/marks has it with index null, label_state for a rect null
});
test("find_label", async () => {
  // /api/find_label?id=proj_a&label=L1 -> {index:0}; label=zzz -> 404
});
test("marks kept across reload", async () => { /* create, /api/reload, still listed */ });
```

Fill the comments with real requests/assertions; use a temp `reviews_file` per test.

- [ ] **Step 2:** Run `node --test tools/batch_review/tests/` → new tests FAIL, old ones pass.
- [ ] **Step 3:** Implement. `Store` owns `this.reviews = new ReviewLog(this.resolve(this.cfg.reviews_file))`, created in the constructor (not in `reload`, which calls `this.reviews.load()`). Pass `req.headers.host` into `frameView`. Old test "colours/links" must keep passing (update only the assertion that expects a direct Scalabel image URL, if any).
- [ ] **Step 4:** Run `node --test tools/batch_review/tests/` → all PASS.
- [ ] **Step 5:** Run `graphify update .` from the repo root.
- [ ] **Step 6: Commit** server.js, tests, config.example.json, config.json, tools/batch_review/.gitignore — `feat(batch-review): review mark API, image pass-through, network links`.

---

### Task 4: Page — tools, drawing marks, create form, checkboxes

**Files:**
- Create: `tools/batch_review/static/review.js`
- Modify: `tools/batch_review/static/index.html` (load `geom.js`, `review.js` before `app.js`; tool bar; Review section in side panel; create-form container)
- Modify: `tools/batch_review/static/app.js` (hooks only)
- Modify: `tools/batch_review/static/app.css`
- Modify: `tools/batch_review/tests/server.test.js` (syntax test covers `geom.js` and `review.js`)

**Interfaces:**
- Consumes: `GET/POST /api/marks` (Task 3); `Geom.*` (Task 1); in `app.js`: `S`, `$`, `paths` (each `{cat, id, path, verts}` — add `poly` = the source poly2d object in `buildPaths`), `draw()`, `api()`, `post()`, `toast()`, `esc()`, `lsGet/lsSet`.
- Produces (global `R` in `review.js`, used by `app.js` and Task 5):
  - `R.tool` (`"pan"|"line"|"part"|"rect"|"circle"`), `R.setTool(t)`.
  - `R.marks` (array from `/api/marks`, after `Geom.orderMarks`), `R.load(batchId) -> Promise` (called by `openBatch` after the batch loads and by Refresh).
  - `R.forFrame(frameName) -> Mark[]` (respecting Show deleted).
  - `R.drawMarks(ctx, s)` — called by `drawNow` for **both** panes after labels, when `#showMarks` is checked.
  - `R.pointer(type: "down"|"move"|"up", pane, e, imgPt:[x,y]) -> boolean` — called first by the pane pointer handlers; returns true when it handled the event (then `app.js` must not pan).
  - `R.selected` (mark id or null), `R.select(id)`, and `R.onChange` callback list (Task 5 subscribes).
- Behaviour:
  - Tool buttons in `#info`: Pan · Line · Part · ▭ · ◯; keys `Esc` Pan, `x` Line, `p` Part, `r` Rect, `c` Circle (add to the help box and `README`). Active tool button highlighted; cursor `crosshair` when not Pan.
  - Line/Part: a click (pointer moved < 4 px) uses `hitTest` (existing) to find the line; drag still pans. Line → `points = Geom.flattenPoly(hit.poly)`. Part → first click stores `{labelId, poly, s}` and draws a start dot; second click on the same label → `Geom.slice`; a click on another line restarts.
  - Rect/Circle: drag draws (never pans); rect from corner to corner, circle from centre; ignore shapes under 3 screen px.
  - After a shape: form `#markForm` near the pointer with Name (empty every time), Note, Save, Cancel; Enter in Name moves to Note; Ctrl/Cmd+Enter saves; Esc cancels. Save → `POST /api/marks` create; on 200 → `R.load` then select the new mark; on error → toast, keep the form.
  - Keys typed in the form must not trigger page shortcuts (existing keydown guard covers INPUT; add TEXTAREA).
  - Drawing per Global Constraints look; `line`/`part` as a dashed band 10 screen px wide; label each visible mark with `m.num` at its bounds' top-left; selected mark drawn thicker.
  - Side panel "Review" section: `#showMarks` (default on), `#onlyMarked`, `#showDeleted` — persisted with `lsSet` like other display settings; `#showMarks`/`#showDeleted` redraw. (`#onlyMarked` behaviour is Task 5.)
  - `M` key is taken (Maps); do not reuse existing keys.

- [ ] **Step 1:** Extend the syntax test to loop over `app.js`, `geom.js`, `review.js` (`new Function(src)` must not throw). Run → FAIL (review.js missing).
- [ ] **Step 2:** Implement. Keep `app.js` changes to hook calls, `paths[].poly`, the TEXTAREA guard and `R.load` calls.
- [ ] **Step 3:** Run `node --test tools/batch_review/tests/` → all PASS.
- [ ] **Step 4: Browser check** (server on a scratch config with a temp `reviews_file`, Scalabel on 8686): draw one of each kind on `AICAD_Annotation_2026-10_96_Review` image 4; each saves, shows on both panes, survives a page reload; Pan drag still pans; "Review marks" off hides them. Then delete the scratch reviews file.
- [ ] **Step 5:** `graphify update .`; **Commit** the five files — `feat(batch-review): draw review marks with notes`.

---

### Task 5: Comments panel, actions, only-marked navigation, label-id search

**Files:**
- Modify: `tools/batch_review/static/review.js`, `static/index.html`, `static/app.js` (navigation hook, search hook), `static/app.css`

**Interfaces:**
- Consumes: Task 4's `R`; `POST /api/marks` reply/status/delete/restore; `GET /api/find_label`.
- Produces: `R.navTargets() -> number[] | null` — sorted frame indexes that have a mark matching the panel filter (non-deleted unless Show deleted), or null when `#onlyMarked` is off. `app.js`'s ◀ ▶, Home/End, slider and number box use it when non-null.
- Behaviour:
  - `<aside id="comments">` on the right of `#work`; toggle button "Comments" in the top bar and key `j`; open/closed remembered with `lsSet`; `relayout()` after toggling.
  - Header: filter select Open · Fixed · All (default Open; remembered); count "N marks".
  - Entries in `R.marks` order (already `orderMarks`), filtered; deleted only with Show deleted. Entry: `num`, kind icon (▭ ◯ ⌇ whole line, ⌇½ part), first line of note, author, local time, state; for line/part also `category · label_id` (click copies the id) and a warning tag `line changed since marked` / `line no longer in Scalabel` from `label_state`; `index === null` → tag `image not in this project`.
  - Click an entry: `go(index)` if needed, then zoom so the mark's bounds fill ~70 % of the pane (centred), select it, expand it.
  - Expanded: full note, replies (name · time · text), full history (type, to, name, time, computer, text), buttons Reply, Mark Fixed / Reopen, Delete / Restore. Each opens an inline form: Name (required, empty every time) and Text (required for Reply, optional otherwise); Save → POST, then `R.load` and keep it expanded.
  - In Pan mode, clicking on a drawn mark (inside rect/circle, or within 6 screen px of a line/part band) selects it and scrolls the panel to it.
  - "Only marked images": with it on, navigation moves within `R.navTargets()`; the slider runs 1..count over those, `#total` shows `/ <count> marked`; the number box jumps to the first marked image at or after the typed number. With none, toast "No marked images" and stay.
  - Find image: if no frame name matches, try `GET /api/find_label` with the typed text; on hit `go(index)` and select the first mark with that `label_id` on that image, else toast as today.
  - After any save the panel, the image and `navTargets` update without a page reload.

- [ ] **Step 1:** Syntax test already covers the files; run it → PASS before changes (sanity).
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Run `node --test tools/batch_review/tests/` → all PASS.
- [ ] **Step 4: Browser check** with two browser windows on a scratch reviews file: reply, Fixed, Reopen, Delete, Show deleted, Restore — history shows all with names and times; both windows saving on the same mark → both kept after Refresh; Only marked images skips clean images; Open/Fixed/All filter; clicking entries zooms to marks; pasting a label id into Find jumps to it. Then delete the scratch file.
- [ ] **Step 5:** `graphify update .`; **Commit** — `feat(batch-review): comments panel, Open/Fixed history, only-marked navigation`.

---

### Task 6: README and the full checklist

**Files:**
- Modify: `tools/batch_review/README.md`

- [ ] **Step 1:** Document: the Review section (tools and keys, forms, checkboxes, comments panel, Open/Fixed/Reopen, delete/restore, label ids and warnings), the `reviews_file` and `host` keys in the config table, where the log lives and that it only grows (with its daily backup), using it from other PCs (the LAN URL printed at startup), and add `x p r c j Esc` to the key table.
- [ ] **Step 2:** Run `node --test tools/batch_review/tests/` → all PASS; restart the real 8687 (`node server.js` in `tools/batch_review`) and walk the spec's **Review checklist** end to end, including from a second device on the network if available; record any failed item and fix before commit.
- [ ] **Step 3:** `graphify update .`; **Commit** README — `docs(batch-review): recording reviews`.
