# Batch Review (8687): recording reviews — design

Date: 2026-12-14 · App: `tools/batch_review` (Node server `server.js`, page `static/`)

## Why

Reviewers today look at a batch on 8687 and keep the problems in a hand-made
spreadsheet (`tools/batch_review/Annotation_imgs_issues.xlsx`: project, issue
type, image numbers). The problems should instead be marked on the image itself,
with a note, inside 8687, so that anyone opening the same batch sees them, an
annotator can fix them in Scalabel and mark them Fixed, and a reviewer can reopen
them. The marks are read in 8687 only; no export is needed.

## Who and where

- 8687 runs on **one shared machine**. Everyone opens it from their own PC over
  the network: reviewers, annotators, people just looking. Usually only one person
  reviews at a time, but simultaneous saves must both be kept.
- There is no login. **The person types their name in the note form every time**
  they add a mark, a reply, or change a state. The page does not remember it.
- Every saved action records the **server time** and the **computer** it came
  from (the client's network address as the server sees it).

## Goals

1. **Mark a line**: the whole line. (Part of a line was built, then removed
   2026-12-14 at the user's request.)
2. **Draw around an area** on the image, in a look no label uses: Lasso (hold and
   draw) or Polygon (click points). (Rectangle, circle and freehand tools were
   built, tried and removed 2026-12-14 at the user's request; their marks still show.)
3. **A note on every mark** (line or outline).
4. **Checkboxes**: "Review marks" shows/hides the marks; "Only marked images"
   makes navigation visit only images that have marks.
5. **A comments panel** listing the marks of the batch in a proper sequence;
   clicking one goes to it.
6. **Open / Fixed state** on every mark; Fixed can go back to Open. Every state
   change is kept in history with who, when and which computer.
7. **Replies** on a mark (e.g. "fixed, please check").
8. **Delete hides, never removes.** Deleted marks are hidden by default; a "Show
   deleted" checkbox shows them, and they can be restored.

## Non-goals

- Nothing is written into Scalabel, its projects, or any export.
- No login, accounts or permissions: anyone on the network can mark, fix, reopen,
  delete, restore.
- No export to Excel/CSV (can come later; the log holds everything needed).
- No editing of a note's text after saving: add a reply instead (keeps history).
  *(Builder-proposed; the user did not ask for edits.)*

## Anti-goals (would make it a failure even if it "works")

- A save by one person silently wiping another person's save.
- Any history being lost or overwritten (states, deletes, replies).
- Review marks that can be mistaken for annotation lines.
- Writing anything into Scalabel data or the export JSON files.
- Needing a database server or `npm install` on the shared machine.

## Constraints

- Keep the app's property "Node 16+ built-ins only, nothing to install".
- No database: none is used by Scalabel (file storage in `local-data/scalabel`)
  or by this app. MySQL/PostgreSQL happen to run on the dev Mac but are unrelated
  and would need a driver package. Node's built-in SQLite is still experimental
  and missing on older Node. → **plain files**.
- Images are huge (≈6000 × 13000 px); the page already draws on screen-sized
  canvases — marks must be drawn the same way (image coordinates, transformed).
- Labels are read live from Scalabel and can change after a mark is made.

## Approaches considered

1. **Add-only log file (chosen).** Every action is one JSON line appended to a log
   file. Two people saving at once = two lines; history is free; nothing is ever
   overwritten. Current state is computed by replaying the log at load time.
2. One JSON file per batch, rewritten on each save. Easier to read by hand, but
   concurrent saves need careful merging and history needs a separate store.
3. A database (existing MySQL/PostgreSQL, or SQLite). Needs a driver package or an
   experimental Node module; the shared machine may not have the server. Rejected
   by the user's "no DB if possible" and the nothing-to-install constraint.

## Design

### Storage

- File: `reviews.jsonl` in a `reviews/` folder next to `server.js` (path
  configurable as `reviews_file` in `config.json`). Git-ignored.
- One line per action. Every line has: `id` (new unique id of the action),
  `mark` (the mark's id), `type`, `t` (server ISO time), `pc` (client address),
  `name` (typed by the person; required, trimmed, max 60 chars), `project`,
  `frame` (frame name, not index — indexes can shift between exports).
- Action types:
  - `create` — also carries `shape` (below), `note` (required, max 2000 chars).
  - `reply` — `text`.
  - `status` — `to: "open" | "fixed"` (optional `text` as a comment).
  - `delete` / `restore` — optional `text` (reason).
- Appends use a single `fs.appendFileSync` of one complete line per action (the
  server is single-threaded, so two requests are written one after the other,
  never interleaved). The server never rewrites or truncates the file.
- At startup and on Refresh the server replays the log into memory:
  mark → {shape, note, author, created, status, deleted, history[]}. A malformed
  line is skipped with a warning (never fatal). Lines for the same mark that arrive
  "at the same moment" simply apply in file order; the last state wins, and both
  stay in history.
- A daily copy `reviews.jsonl.bak-<date>` is taken before the first append of the
  day (same pattern as the lat/lon CSV).

### Shapes (all in image pixel coordinates)

- `rect`: `{kind:"rect", x, y, w, h}`.
- `circle`: `{kind:"circle", cx, cy, r}`.
- `line`: whole label line — `{kind:"line", label_id, category, points:[[x,y]…]}`.
- `part`: part of a line — `{kind:"part", label_id, category, points:[[x,y]…]}`
  where `points` is the stretch between the two clicked spots.
- For `line` and `part`, the **points themselves are stored** (the line flattened
  from its Bezier curves into a polyline), so the mark stays where it was even if
  the label is later edited or deleted in Scalabel.
- **The label id is a first-class reference** (the id the hover tooltip shows,
  e.g. `curb_road_edge · Gy3RtVlCBqP8Odun`):
  - shown with the category on the mark's panel entry and in its details, and
    copyable with one click (so it can be quoted to an annotator);
  - the **Find image** box also accepts a label id and jumps to the image and
    mark that use it;
  - when the batch is shown, each line/part mark is checked against the live
    labels: **"line changed since marked"** when the label with that id now has
    different points, **"line no longer in Scalabel"** when no label has that id
    (e.g. deleted, or split by the cut tool, which gives new ids). The stored
    points are still drawn either way.

- Freehand (added 2026-12-14 at the user's request). Five tools were tried; the
  user removed Pen and Brush, asked that Free and Polygon always close, and then
  removed Free (and Part, Rect, Circle): the tools left are Line, Lasso, Polygon.
  `rect`, `circle`, `part` and `free` marks made before stay valid: still stored,
  shown and listed.
  - `free`: `{kind:"free", closed:true, points:[[x,y]…]}` (3 points or more): a
    closed outline, always. The server refuses `closed:false` and the old
    `brush` kind.
  - Made by Lasso (hold and draw; closes when you let go) and Polygon (click points; clicking the first point,
    double-click or Enter closes it; Backspace removes the last point).
  - Strokes are simplified (about 0.5 screen px) before saving; a stroke under
    about 5 screen px is not saved. Keys: X line, K lasso, Y polygon. With any
    mark tool on, double-click does not zoom.

### Marking on the page

- A **Mark** tool selector in the info bar: `Line` · `Lasso` · `⬠ Poly` (changed
  2026-12-14 at the user's request: Part, Rect, Circle and Free removed after trying
  them; no Pan button either: clicking the active tool
  again, or `Esc`, turns marking off). Keys: others the builder picks
  without clashing with existing keys (see README key table).
- With no tool on, the page behaves exactly as today.
- `Line`: click a line (existing hit test) → that whole line is selected.
- `Lasso`: hold and draw around the area; it closes when the button is let go.
- `Poly`: click point by point; clicking the first point, double-click or Enter
  closes it (3 points or more); Backspace removes the last point; Esc cancels.
  Dragging still moves the image while placing points.
- With no tool on, clicking a mark selects it and opens the comments panel at it
  (listed even if the Open / Fixed filter would hide it).
- While a new-mark form is open, starting another shape is refused (the typed
  note would be lost).
- Marks can be drawn on either pane (both move together); they are drawn on the
  **Annotated** pane, and also on the Original pane (so the raw image under the
  mark can be checked) — *builder may make the Original pane optional*.
- After a shape is drawn, a small form opens next to it: **Name** (required),
  **Note** (required), Save / Cancel. Nothing is saved until Save.

### How marks look

- Open marks: **white dashed outline with a thin dark edge** — no label colour is
  white or dashed. Part/line marks are drawn as a wider dashed band along the line.
- Fixed marks: the same outline in grey, thinner.
- Deleted marks (only with "Show deleted"): faint, dotted.
- The selected mark (from the panel or a click): thicker, with its number shown.
- Each mark shows its sequence number (see panel) next to it.

### Side panel

- Under Category, a **Review marks** checkbox (show/hide all marks; remembered like
  the other display settings).
- **Only marked images**: ◀ ▶, slider, number box, Home/End move only among
  images with at least one mark matching the panel's state filter. The image
  count shows e.g. "3 of 12 marked".
- **Show deleted**: deleted marks are drawn and listed.

### Comments panel (right side, can be hidden like the side panel)

- Lists every mark of the current batch.
- **Order**: by image number, then on each image top to bottom (by the mark's
  top edge), then left to right. Each mark gets a number `#<image>.<k>` from
  this order.
- Filter: Open · Fixed · All (default Open).
- Each entry: number, shape icon, first line of the note, author, time, state.
- Clicking an entry: go to that image, zoom to fit the mark with some margin,
  select it, and expand its details: full note, replies, and full history
  (every create/reply/status/delete/restore with name, time, computer).
- In the expanded entry: **Reply**, **Mark Fixed** / **Reopen**, **Delete** /
  **Restore** — each asks for Name (required) and an optional/required text
  (reply text required; others optional).

### Network use (needed for the shared machine)

- `host` defaults to `0.0.0.0` in the shipped config so other PCs can connect.
- Today the page loads images straight from `scalabel_url`
  (`http://localhost:8686`), which on another PC means *that PC*. Images must be
  **passed through 8687** (a `/scimg?...` route that fetches from Scalabel and
  streams it back), and **"Open in Scalabel" must use the host the browser used**
  (same host name, Scalabel's port) instead of `localhost`.
- Write requests keep the existing `X-Batch-Review: 1` header check.

### Server API (shape left to the builder; behaviour fixed)

- Read the marks of a batch (all, including deleted, with history) — one call per
  batch, refreshed after every save and on Refresh.
- Append an action (create / reply / status / delete / restore). The server
  validates it (known mark for non-create; required name/note; shape fields are
  finite numbers; status only `open`/`fixed`) and fills in `id`, `t`, `pc`.
  Returns the updated mark.

## Left to the builder

Code structure, route names, exact keys for the new tools, exact colours/dash
patterns within "white dashed / grey / faint dotted", the form's look, and how the
Bezier curves are flattened (the existing page already builds Path2D from them).

## Review checklist (to go through the finished app)

Setup and network
- [ ] `node server.js` still starts with nothing installed; existing tests pass.
- [ ] From a second PC on the network: the page opens, images load, "Open in
      Scalabel" opens the right image on the shared machine.
- [ ] Nothing in `local-data/scalabel` or any export file changes after marking.

Marking
- [ ] With no tool on, the page behaves exactly as before (drag pans, scroll zooms).
- [ ] Line: clicking a line selects the whole line.
- [ ] Lasso: an open stroke closes into an outline when the button is let go.
- [ ] Polygon: clicking the first point, double-click and Enter each close it;
      Backspace removes the last point; Esc cancels; dragging still pans.
- [ ] Lasso and Polygon marks can be drawn on either pane and show on both.
- [ ] Older rect / circle / part marks still show, list and take actions.
- [ ] Clicking a mark on the image (no tool on) opens the comments panel at it.
- [ ] Marks are clearly distinct from every label colour, at any zoom.
- [ ] Save is refused without a Name or without a Note; Cancel saves nothing.

Notes, states, history
- [ ] Every mark shows note, author, time.
- [ ] Reply adds to the mark; the original note is unchanged.
- [ ] Mark Fixed, then Reopen: both steps appear in history with name, time,
      computer.
- [ ] Delete hides the mark; "Show deleted" shows it; Restore brings it back;
      history shows both.
- [ ] Two browsers saving on the same image at the same moment: both actions kept.
- [ ] Marking Fixed a mark someone else already fixed: refused, and the panel
      refreshes to show it Fixed.
- [ ] Scalabel stopped: marks keep their image numbers (last labels reused).
- [ ] After a server restart every mark, reply and history entry is still there.
- [ ] A label edited/deleted in Scalabel: the line/part mark stays where it was.
- [ ] Line/part marks show the label id and category; the id copies with a click.
- [ ] Typing a label id in Find image jumps to its image and mark.
- [ ] Editing that line in Scalabel shows "line changed since marked";
      deleting it shows "line no longer in Scalabel".

Checkboxes and panel
- [ ] "Review marks" off hides all marks; on shows them; remembered on reload.
- [ ] "Only marked images": ◀ ▶ / slider / jump visit only marked images.
- [ ] Comments panel order: image number, then top to bottom on the image.
- [ ] Open / Fixed / All filter works, in the panel and for "Only marked images".
- [ ] Clicking a panel entry goes to the image and zooms to the mark.

Files
- [ ] `reviews.jsonl` only ever grows; a daily backup is made.
- [ ] A broken line in the log is skipped with a warning, the rest loads.
