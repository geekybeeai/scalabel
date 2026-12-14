# Batch Review

A web page for reviewing Scalabel projects one batch (project) at a time, at http://localhost:8687. The projects, their labels and their images all come **live from the Scalabel server**, so no export files are needed. It shows:

- the original image and the annotated image side by side, in Scalabel's colours, with zoom and pan kept in step;
- Scalabel-style navigation: previous / next, a number box to jump, and a slider;
- "Open in Scalabel" on the same image;
- the image's lat / lon (copyable), with Google Maps and Street View links;
- a link to the image's CAD picture;
- a checkbox per class, plus line width, opacity and brightness controls;
- **review marks**: mark a whole line, or draw around an area (lasso or polygon), with a note, replies and an Open / Fixed state, listed in a comments panel (see [Recording reviews](#recording-reviews)).

## Setup (any system: Windows, macOS, Linux)

It needs only **Node.js 16 or newer**, which Scalabel already needs. There is nothing to install: no `npm install`, no Python.

1. Copy the `batch_review` folder anywhere.
2. Copy `config.example.json` to `config.json` and set `scalabel_url`, the CAD folder and the lat/lon CSV (see below).
3. Start Scalabel, then run `node server.js` inside the folder.
4. Open http://localhost:8687. Other PCs on the network use one of the `from other PCs:` addresses it prints.

```bash
cd batch_review
node server.js                      # uses config.json in this folder
node server.js --config other.json  # another config
node server.js --port 8690          # another port
```

It prints:
- how many lat/lon rows and CAD images it found;
- how many Scalabel projects it lists;
- any warnings, for example a path that does not exist or Scalabel not running.

To stop it, press Ctrl+C.

## config.json

A relative path is resolved from the folder that holds the config file. On Windows, write paths with `/`, as in `C:/scalabel/local-data`, or escape backslashes as `C:\\scalabel\\local-data`.

| Key | What it is |
|---|---|
| `scalabel_url` | The Scalabel server, e.g. `http://localhost:8686`. The project list, labels and images are read from it, and "Open in Scalabel" links to it. |
| `projects` | Optional list of project names to show, in that order. When empty, every Scalabel project is listed except those matching `hide_projects`. |
| `hide_projects` | Regular expression for projects to leave out of the list. The default `_fix_\|^zz_` hides the QA review rounds and test projects. |
| `live_cache_seconds` | How long a project's labels are reused before Scalabel is asked again (default 30). **Refresh** always fetches them fresh. |
| `task_size` | Scalabel project task size (50 for these projects). Used to work out the image's task and item. |
| `cad_dir` | Folder of CAD images, searched at any depth. |
| `manual_csv` | Only for older versions, which saved typed-in lat/lon to `manual_locations.csv`. If that file exists, its values are merged into the CSV once, and it is renamed `.migrated-<time>`. |
| `geo_csv` | A CSV file, or a list of them, holding image name, lat and lon (see below). The default is `image_locations.csv` in this folder. |
| `image_root` | Optional. A local folder the frame urls start from, e.g. `.../local-data`. When it's set and the file is there, the image is read from disk; otherwise it loads from Scalabel. |
| `port`, `host` | Default `8687` / `0.0.0.0`: other machines on the network can open the page. Set `host` to `127.0.0.1` to allow this machine only. |
| `reviews_file` | The review-marks log, default `reviews/reviews.jsonl` in this folder (see below). |

## Matching images to CAD images and CSV rows

Images are matched by name, ignoring the folder, the extension, a trailing `_verification` / `_input` / `_z20`, upper/lower case, and the difference between `-`, `_` and spaces. So `854_verification.png`, `854.png` and `854_input.png` all match each other.

**CSV.** The file needs a header row. Its separator can be `,`, `;` or tab. The tool picks the columns as follows:
- **image:** a header named `image`, `image_name`, `name`, `file` or `filename`, or else one containing "image", "name" or "file";
- **lat:** a header named `lat` or `latitude`, or else one containing "lat";
- **lon:** a header named `lon`, `lng`, `long` or `longitude`, or else one containing "lon" or "lng".

Rows with a bad lat/lon are skipped and reported as warnings.

```csv
image_name,latitude,longitude
854_verification.png,33.7701234,-118.1937456
```

## Adding lat / lon on the page

- **Upload CSV…** (side panel, Lat / Lon):
  - The CSV is checked first. A file with no usable row is refused, and nothing is written.
  - It is saved as the first `geo_csv` file, or as `image_locations.csv` in this folder when none is set.
  - When that file already exists, the page asks before replacing it. The old file is kept as `<name>.bak-<date-time>`.
- **Typed in, one image:** press **E**, or click **Add lat/lon** / ✎ in the info row.
  - Type `lat, lon` (e.g. `33.7701, -118.1937`), or paste a Google Maps link, then press Enter.
  - The value is saved **into the lat/lon CSV**, so it is kept:
    - an image already in the CSV has its row updated in place (its other columns and the row order are kept);
    - a missing image gets a new row.
  - With several `geo_csv` files, the file that already has the image is the one updated; a new image goes into the first file.
  - Before the first change of each day, the CSV is copied to `<name>.bak-<date>`.
- Writing is allowed only from this page. Other web sites cannot post to it, because the page sends a header they cannot set.

## Using it

- **Labels are live:** they come from Scalabel (`/getExport`) and are reused for up to `live_cache_seconds`.
- **Refresh:** fetches the latest labels and project list from Scalabel, and re-reads the lat/lon CSV and the CAD folder. There is no need to restart.
- **Scalabel not running:** the top bar says so. Start Scalabel, then press Refresh.
- **Find image by name:** jumps to an image in the batch.
- The page remembers your place: the last batch, the image in each batch, the hidden classes and the display settings. The address bar has `#b=<batch>&i=<number>`, so a copied address opens the same image.
- **Keys:**

  | Key | Action |
  |---|---|
  | ← / → | previous / next image |
  | G | jump to an image number |
  | F | fit the picture to the window (its black border left out) |
  | + / − | zoom in / out |
  | O | open in Scalabel |
  | M | Google Maps |
  | S | Street View |
  | L | copy "lat, lon" |
  | E | type / edit the lat, lon of this image |
  | H | hide / show all lines |
  | 1 … 9 | toggle a class |
  | B | hide / show the side panel |
  | V | next layout |
  | J | show / hide the comments panel |
  | Esc | stop marking (and close a new-mark form) |
  | X / K / Y | mark a whole line / lasso / polygon (Enter closes a polygon, Backspace removes a point) |
  | ? | help |

- **Mouse:**
  - Scroll to zoom, as in Scalabel.
  - A trackpad side-swipe, tilt wheel or **Shift + scroll** scrolls the image left / right.
  - Drag to pan; double-click to zoom in.
  - Either image can be used; both move together.
- **More room for the images:**
  - ☰ (or **B**) hides the side panel.
  - **Layout** (or **V**) switches between side by side and top and bottom. "Auto", the default, picks whichever shows the picture larger, so wide strips stack. Fit and Auto go by the picture itself, leaving out the black border around it.
  - **?** lists the keys.
  - Click the lat or lon value to copy it; the Copy button copies both.

"Open in Scalabel" opens `label?project_name=…&task_index=…&item=…`. The `item` value counts from 1 within the task. The image number is its position in the export, which matches its position in the Scalabel project for an export made from that project.

## Recording reviews

Anyone who opens the page (from this machine or another PC) can mark problems on an image. The marks are kept by this server only: nothing is written into Scalabel or any export.

**Marking.** Pick a tool in the info row (or press its key). Click the tool again, or press **Esc**, to stop marking: then dragging moves the image as before, and clicking a mark selects it.

| Tool | Key | How |
|---|---|---|
| Line | X | Click a line: the whole line is marked. |
| Lasso | K | Hold the button and draw around the area: it closes when you let go. |
| ⬠ Poly | Y | Click point by point. Click the first point, double-click or press **Enter** to close it (3 points or more); **Backspace** removes the last point; **Esc** cancels. |

Lasso and polygon marks are always closed outlines. While placing polygon points, dragging still moves the image. With no tool on, clicking a mark selects it and opens the comments panel at it (the smallest mark wins where marks overlap). With a mark tool on, double-click does not zoom. Marks made earlier with the removed Part, Rect, Circle and Free tools are still shown and listed.

Lines must be shown (Show lines, and the class ticked) to be picked. After a shape, a form opens: type **your name** and a **note**, then **Save mark** (Ctrl+Enter); Esc cancels. The name is asked every time: the page never fills it in, but the box suggests names already used in this batch. While a tool is on, a line over the images says what it does and how to stop.

Marks are white dashed outlines with a light fill (no label uses that look) on both the Original and the Annotated image, each with its number. Fixed marks are grey with a green ✓ number; deleted ones (only with Show deleted) faint and dotted. With no tool on, pointing at a mark shows its note; clicking it opens the comments panel at it.

**Side panel, Review:**
- **Show review marks:** show / hide the marks.
- **Only marked images** (the number of such images in brackets): ◀ ▶, ← →, Home / End, the slider and the number box move only among images with a mark that the comments filter shows. The total reads e.g. `/ 65 · 12 marked`.
- **Show deleted:** draw and list deleted marks too.

**Comments panel** (Comments button or **J**):
- Every mark of the batch, grouped by image (the image on screen is marked "shown"; click a group heading to go there), then top to bottom on the image. Numbers read `#<image>.<k>`. Pointing at an entry highlights its mark on the image.
- Filter: **Open**, **Fixed** or **All**, each with its count. The Comments button shows the number of open marks.
- Click an entry to go to its image and zoom to it. Its details show the full note, replies, the buttons and the full **history**: every step with the name, time and computer (network address).
- **Reply**, **Mark Fixed** / **Reopen**, **Delete** / **Restore** each ask for your name; the text is required for a reply, optional otherwise. Delete only hides a mark.
- For a line or part mark, the **label id** (as in the hover tooltip) is shown; click it to copy. A warning shows when that line was **changed since marked** or is **no longer in Scalabel**; the mark stays where it was drawn.
- **Find image** also takes a label id: it goes to that image and selects its mark.

**Where the marks are kept.** `reviews/reviews.jsonl` (setting `reviews_file`), one line per action (create, reply, status, delete, restore). The file is only ever added to, never rewritten, so two people saving at the same moment are both kept, and nothing in the history is lost. Before the first change of each day it is copied to `reviews.jsonl.bak-<date>`. A broken line (e.g. from a power cut) is skipped with a warning; the rest loads. Refresh re-reads it.

## Tests

```bash
node --test tools/batch_review/tests/*.test.js
```
