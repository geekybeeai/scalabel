"use strict";
// node --test tools/batch_review/tests
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const S = require("../server.js");

test("norm matches frames, CAD images and CSV rows", () => {
  assert.equal(S.norm("items/a/b/854_verification.png"), "854");
  assert.equal(S.norm("100466_200674_input.png"), "100466_200674");
  assert.equal(S.norm("100070-200340.png"), "100070_200340");
  assert.equal(S.norm("MLC 5_verification_z20.png"), "mlc_5");
  assert.equal(S.norm("C:\\x\\854.PNG"), "854");
});

test("Scalabel deep link (1-based item within the task)", () => {
  const link = new URL(S.scalabelLink("http://h:8686/", "p q", 117, 50));
  assert.equal(link.pathname, "/label");
  assert.equal(link.searchParams.get("project_name"), "p q");
  assert.equal(link.searchParams.get("task_index"), "2");
  assert.equal(link.searchParams.get("item"), "18");
  assert.equal(new URL(S.scalabelLink("http://h", "p", 0, 0)).searchParams.get("item"), "1");
});

test("maps links", () => {
  const m = S.mapsLinks(33.1, -117.2);
  assert.match(m.maps, /query=33\.1,-117\.2$/);
  assert.match(m.streetview, /map_action=pano&viewpoint=33\.1,-117\.2$/);
});

test("CSV: quoted fields, ; delimiter, header variants, bad rows skipped", () => {
  const a = S.readGeoCsv('Image Name,Latitude,Longitude\n"854_verification.png",33.5,-117.1\nx.png,abc,1\n', "a.csv");
  assert.deepEqual(a.geo, { 854: [33.5, -117.1] });
  assert.equal(a.warn.length, 1);
  const b = S.readGeoCsv("\uFEFFfile;lat;lng\r\n100466_200674_input.png;10;20\r\nbad.png;95;0\r\n", "b.csv");
  assert.deepEqual(b.geo, { "100466_200674": [10, 20] });
  assert.match(b.warn[0], /out of range/);
  assert.match(S.readGeoCsv("a,b\n1,2\n", "c.csv").warn[0], /need image, lat and lon/);
  assert.deepEqual(S.parseCsv('a,"b ""q"", c"\n'), [["a", 'b "q", c']]);
});

test("paths cannot escape their root", () => {
  const root = path.resolve("/tmp/root");
  assert.equal(S.inside(root, "a/b.png"), path.join(root, "a/b.png"));
  assert.equal(S.inside(root, "../etc/passwd"), null);
  assert.equal(S.inside(root, "/a/../../x"), null);
  assert.equal(S.inside(null, "a"), null);
});

test("colours follow Scalabel", () => {
  assert.deepEqual(S.categoryColor("curb_road_edge", 0), [210, 50, 50]);
  assert.deepEqual(S.categoryColor("without_curb_road_edge", 0), [50, 200, 50]);
  assert.deepEqual(S.categoryColor("something_new", 7), [180, 60, 220]);
});

function fixture() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "br-"));
  fs.mkdirSync(path.join(d, "cad/Batch_1"), { recursive: true });
  fs.writeFileSync(path.join(d, "cad/Batch_1/854_input.png"), "CAD1");
  fs.writeFileSync(path.join(d, "geo.csv"), "image,lat,lon\n854.png,33.5,-117.25\n");
  return d;
}

/** A stand-in Scalabel: /getProjectNames, /getExport and /items/... (counts export calls). */
function fakeScalabel() {
  const lab = { id: "L1", category: "curb_road_edge", attributes: {},
    poly2d: [{ vertices: [[0, 0], [5, 5], [6, 6], [10, 0]], types: "LCCL", closed: false }] };
  const exp = { frames: [{ name: "items/a b/854_verification.png", url: "items/a b/854_verification.png", labels: [lab] },
    { name: "items/a b/855_verification.png", url: "items/a b/855_verification.png", labels: [] }],
  config: { categories: [{ name: "curb_road_edge" }, { name: "dashed_white_line" }] } };
  const calls = { exports: 0, down: false };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/getProjectNames") {
      res.end(JSON.stringify(["proj_a", "proj_a_export_x_fix_curb_soft_v2", "zz_test"]));
    } else if (calls.down) { res.statusCode = 502; res.end("{}"); // Scalabel restarting
    } else if (u.pathname === "/getExport" && u.searchParams.get("project_name") === "proj_a") {
      calls.exports++; res.end(JSON.stringify(exp));
    } else if (u.pathname === "/items/a%20b/854_verification.png") { res.setHeader("Content-Type", "image/png"); res.end("PNG1"); }
    else { res.statusCode = 404; res.end("{}"); }
  });
  return { srv, calls, exp };
}

function get(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p }, (res) => {
      const c = []; res.on("data", (x) => c.push(x));
      res.on("end", () => resolve({ code: res.statusCode, type: res.headers["content-type"], body: Buffer.concat(c).toString() }));
    }).on("error", reject);
  });
}
const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));

test("server: projects, labels and images from Scalabel; CAD, geo, static, errors", async () => {
  const d = fixture();
  const sc = fakeScalabel();
  const scPort = await listen(sc.srv);
  const store = new S.Store({ scalabel_url: `http://127.0.0.1:${scPort}`, cad_dir: "cad", geo_csv: ["geo.csv"],
    task_size: 50, live_cache_seconds: 30 }, d);
  const srv = http.createServer(S.makeHandler(store));
  const port = await listen(srv);
  try {
    const bl = JSON.parse((await get(port, "/api/batches")).body);
    assert.deepEqual(bl.batches.map((b) => b.name), ["proj_a"]); // _fix_ and zz_ projects hidden
    assert.equal(bl.error, null);
    assert.equal(bl.geo_rows, 1);
    assert.equal(bl.cad_images, 1);
    const b = JSON.parse((await get(port, "/api/batch?id=proj_a")).body);
    assert.deepEqual(b.frames.map((f) => f.short), ["854_verification.png", "855_verification.png"]);
    assert.deepEqual(b.categories.map((c) => c.display), ["curb_road_edge", "dashed_line"]);
    const f = JSON.parse((await get(port, "/api/frame?id=proj_a&i=0")).body);
    assert.equal(f.labels[0].poly2d[0].types, "LCCL");
    assert.equal(f.geo.lat, 33.5);
    assert.equal(f.cad.file, "Batch_1/854_input.png");
    assert.match(f.scalabel, /project_name=proj_a&task_index=0&item=1$/);
    assert.match(f.image, /^\/scimg\?/); // from Scalabel, passed through this server
    assert.equal((await get(port, f.image)).body, "PNG1");
    assert.equal(sc.calls.exports, 1); // one /getExport for the batch and its frame (cached)
    assert.equal((await get(port, f.cad.url)).body, "CAD1");
    const f2 = JSON.parse((await get(port, "/api/frame?id=proj_a&i=1")).body);
    assert.equal(f2.geo, null);
    assert.equal(f2.cad, null);
    assert.equal((await get(port, "/api/frame?id=proj_a&i=5")).code, 404);
    assert.equal((await get(port, "/api/batch?id=nope")).code, 500); // Scalabel has no such project
    await get(port, "/api/reload");
    await get(port, "/api/batch?id=proj_a");
    assert.equal(sc.calls.exports, 2); // Refresh asks Scalabel again
    assert.equal((await get(port, "/img?p=../geo.csv")).code, 404);
    assert.equal((await get(port, "/static/../server.js")).code, 404);
    assert.match((await get(port, "/")).body, /Batch Review/);
    assert.equal((await get(port, "/static/app.js")).code, 200);
    // Scalabel down: the page gets an error message, the server keeps running
    sc.srv.close();
    store.cfg.scalabel_url = "http://127.0.0.1:1";
    store.reload();
    const down = JSON.parse((await get(port, "/api/batches")).body);
    assert.match(down.error, /Scalabel not reachable/);
    assert.equal((await get(port, "/static/app.js")).code, 200);
  } finally {
    srv.close(); sc.srv.close();
  }
});

test("projects from the config replace Scalabel's list", async () => {
  const store = new S.Store({ projects: ["b", "a"], scalabel_url: "http://127.0.0.1:1" }, os.tmpdir());
  assert.deepEqual(await store.batches(), ["b", "a"]);
});

test("parseLatLon reads typed pairs and Google Maps links", () => {
  assert.deepEqual(S.parseLatLon("33.77, -118.19"), [33.77, -118.19]);
  assert.deepEqual(S.parseLatLon(" 33.77 -118.19 "), [33.77, -118.19]);
  assert.deepEqual(S.parseLatLon("https://www.google.com/maps/@33.7701,-118.1937,17z"), [33.7701, -118.1937]);
  assert.deepEqual(S.parseLatLon("https://www.google.com/maps/search/?api=1&query=33.1,-117.2"), [33.1, -117.2]);
  assert.equal(S.parseLatLon("95, 1"), null);
  assert.equal(S.parseLatLon("hello"), null);
});

function post(port, p, body, type, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: p, method: "POST",
      headers: { "Content-Type": type, "X-Batch-Review": "1", ...(headers || {}) } }, (res) => {
      const c = []; res.on("data", (x) => c.push(x));
      res.on("end", () => resolve({ code: res.statusCode, d: JSON.parse(Buffer.concat(c).toString() || "{}") }));
    });
    req.on("error", reject); req.end(body);
  });
}

test("upload a CSV and type in lat/lon from the page", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "br-geo-"));
  const sc = fakeScalabel();
  const scPort = await listen(sc.srv);
  const store = new S.Store({ scalabel_url: `http://127.0.0.1:${scPort}`, geo_csv: [] }, d);
  const srv = http.createServer(S.makeHandler(store));
  const port = await listen(srv);
  try {
    let bl = JSON.parse((await get(port, "/api/batches")).body);
    assert.equal(bl.geo_file, "image_locations.csv");
    assert.equal(bl.geo_file_exists, false);
    // no header from the page -> refused; a CSV with no usable row -> refused, nothing written
    assert.equal((await post(port, "/api/geo/upload", "image,lat,lon\n854.png,1,2\n", "text/csv", { "X-Batch-Review": "0" })).code, 403);
    const bad = await post(port, "/api/geo/upload", "a,b\n1,2\n", "text/csv");
    assert.equal(bad.code, 400);
    assert.equal(fs.existsSync(path.join(d, "image_locations.csv")), false);
    // first upload is saved as image_locations.csv
    const up = await post(port, "/api/geo/upload", "image,lat,lon\n854_verification.png,10,20\n", "text/csv");
    assert.equal(up.code, 200);
    assert.equal(up.d.rows, 1);
    let f = JSON.parse((await get(port, "/api/frame?id=proj_a&i=0")).body);
    assert.deepEqual([f.geo.lat, f.geo.lon, f.geo.file], [10, 20, "image_locations.csv"]);
    // a second upload asks first, then replaces and keeps the old file as a backup
    const again = await post(port, "/api/geo/upload", "image,note,lat,lon\n854.png,keep me,11,21\n", "text/csv");
    assert.equal(again.code, 409);
    assert.equal(again.d.old_rows, 1);
    const rep = await post(port, "/api/geo/upload?replace=1", "image,note,lat,lon\n854.png,keep me,11,21\n", "text/csv");
    assert.equal(rep.code, 200);
    assert.match(rep.d.backup, /^image_locations\.csv\.bak-/);
    assert.match(fs.readFileSync(path.join(d, rep.d.backup), "utf8"), /854_verification\.png,10,20/);
    // typed in: updates the image's row in place (other columns kept), or adds a row
    const csv = () => fs.readFileSync(path.join(d, "image_locations.csv"), "utf8");
    const set = (name, text) => post(port, "/api/geo/set", JSON.stringify({ name, text }), "application/json");
    assert.equal((await set("items/a b/854_verification.png", "nonsense")).code, 400);
    assert.equal(csv(), "image,note,lat,lon\n854.png,keep me,11,21\n"); // nothing written
    const u = await set("items/a b/854_verification.png", "https://www.google.com/maps/@33.5,-117.25,18z");
    assert.equal(u.code, 200);
    assert.equal(u.d.result, "updated");
    assert.deepEqual([u.d.geo.lat, u.d.geo.lon], [33.5, -117.25]);
    assert.equal(csv(), "image,note,lat,lon\n854.png,keep me,33.5,-117.25\n");
    const n = await set("items/a b/855_verification.png", "12, 22");
    assert.equal(n.d.result, "added");
    assert.equal(csv(), "image,note,lat,lon\n854.png,keep me,33.5,-117.25\n855_verification.png,,12,22\n");
    assert.equal((await set("items/a b/855_verification.png", "12.5, 22.5")).d.result, "updated"); // no duplicate row
    assert.equal(csv().split("\n").filter(Boolean).length, 3);
    f = JSON.parse((await get(port, "/api/frame?id=proj_a&i=1")).body);
    assert.deepEqual([f.geo.lat, f.geo.lon], [12.5, 22.5]);
    bl = JSON.parse((await get(port, "/api/batches")).body);
    assert.deepEqual([bl.geo_rows, bl.geo_file_exists], [2, true]);
    store.reload(); // kept across a reload / restart
    assert.deepEqual([store.geoFor("855.png").lat], [12.5]);
    // one backup per day, taken before the first change
    const baks = fs.readdirSync(d).filter((x) => /^image_locations\.csv\.bak-\d{8}$/.test(x));
    assert.equal(baks.length, 1);
    assert.equal(fs.readFileSync(path.join(d, baks[0]), "utf8"), "image,note,lat,lon\n854.png,keep me,11,21\n");
  } finally {
    srv.close(); sc.srv.close();
  }
});

test("typed lat/lon goes to the file that has the image; an old manual_locations.csv is merged once", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "br-geo2-"));
  fs.writeFileSync(path.join(d, "a.csv"), "image,lat,lon\n1.png,1,1\n");
  fs.writeFileSync(path.join(d, "b.csv"), "file;lat;lng\n2.png;2;2\n");
  fs.writeFileSync(path.join(d, "manual_locations.csv"), "image,lat,lon\n1_verification.png,5,5\n9.png,9,9\n");
  const store = new S.Store({ geo_csv: ["a.csv", "b.csv"], scalabel_url: "http://127.0.0.1:1" }, d);
  // migration: merged into the first file, old file renamed (not deleted)
  assert.equal(fs.readFileSync(path.join(d, "a.csv"), "utf8"), "image,lat,lon\n1.png,5,5\n9.png,9,9\n");
  assert.equal(fs.existsSync(path.join(d, "manual_locations.csv")), false);
  assert.equal(fs.readdirSync(d).filter((x) => x.startsWith("manual_locations.csv.migrated-")).length, 1);
  // an image of b.csv is updated in b.csv, keeping its ; separator
  assert.equal(store.setGeo("x/2_verification.png", 3, 4).file, "b.csv");
  assert.equal(fs.readFileSync(path.join(d, "b.csv"), "utf8"), "file;lat;lng\n2.png;3;4\n");
  assert.equal(store.setGeo("x/7.png", 7, 7).file, "a.csv"); // new image -> first file
  assert.equal(store.setGeo("x/7.png", 95, 7).code, 400);
});

test("exact file name wins over the loose match (dash vs underscore)", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "br-geo3-"));
  fs.writeFileSync(path.join(d, "g.csv"), "image_name,latitude,longitude\n98736-201751_verification.png,35.3556,-119.0311\n98736_201751_verification.png,35.3563,-119.0308\n");
  const store = new S.Store({ geo_csv: ["g.csv"], scalabel_url: "http://127.0.0.1:1" }, d);
  assert.equal(store.geoFor("items/b1/98736-201751_verification.png").lat, 35.3556);
  assert.equal(store.geoFor("items/b2/98736_201751_verification.png").lat, 35.3563);
  // typing a value updates the exactly matching row, not the other image's
  assert.equal(store.setGeo("items/b2/98736_201751_verification.png", 35.4, -119.1).result, "updated");
  assert.equal(fs.readFileSync(path.join(d, "g.csv"), "utf8"),
    "image_name,latitude,longitude\n98736-201751_verification.png,35.3556,-119.0311\n98736_201751_verification.png,35.4,-119.1\n");
  assert.equal(store.geoFor("items/b1/98736-201751_verification.png").lat, 35.3556);
});

test("page scripts have no syntax error, and index.html loads them in order", () => {
  for (const f of ["geom.js", "review.js", "app.js"]) {
    const src = fs.readFileSync(path.join(__dirname, "../static", f), "utf8");
    assert.doesNotThrow(() => new Function(src), f);
  }
  const html = fs.readFileSync(path.join(__dirname, "../static/index.html"), "utf8");
  const order = ["geom.js", "review.js", "app.js"].map((f) => html.indexOf(`/static/${f}`));
  assert.ok(order.every((k) => k > 0) && order[0] < order[1] && order[1] < order[2], String(order));
});

// ---------- review marks, image pass-through, links for other PCs ----------
const Geom = require("../static/geom.js");

function getH(port, p, headers) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p, headers }, (res) => {
      const c = []; res.on("data", (x) => c.push(x));
      res.on("end", () => resolve({ code: res.statusCode, type: res.headers["content-type"], body: Buffer.concat(c).toString() }));
    }).on("error", reject);
  });
}

async function marksServer() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "br-marks-"));
  const sc = fakeScalabel();
  const scPort = await listen(sc.srv);
  const store = new S.Store({ scalabel_url: `http://localhost:${scPort}`, reviews_file: "rv/reviews.jsonl" }, d);
  const srv = http.createServer(S.makeHandler(store));
  const port = await listen(srv);
  return { d, sc, scPort, store, port, close: () => { srv.close(); sc.srv.close(); } };
}
const json = (s) => JSON.stringify(s);
const L1_POINTS = () => Geom.flattenPoly({ vertices: [[0, 0], [5, 5], [6, 6], [10, 0]], types: "LCCL", closed: false });

test("scalabelBase", () => {
  assert.equal(S.scalabelBase("http://localhost:8686", "10.0.0.5:8687"), "http://10.0.0.5:8686");
  assert.equal(S.scalabelBase("http://127.0.0.1:8686/", "pc.lan:8687"), "http://pc.lan:8686");
  assert.equal(S.scalabelBase("http://sc.lan:8686", "10.0.0.5:8687"), "http://sc.lan:8686");
  assert.equal(S.scalabelBase("http://localhost:8686", undefined), "http://localhost:8686");
});

test("links and images use the request host", async () => {
  const t = await marksServer();
  try {
    const f = JSON.parse((await getH(t.port, "/api/frame?id=proj_a&i=0", { Host: "10.0.0.5:8687" })).body);
    assert.ok(f.scalabel.startsWith(`http://10.0.0.5:${t.scPort}/label?`), f.scalabel);
    assert.match(f.image, /^\/scimg\?/);
    const img = await get(t.port, f.image);
    assert.equal(img.code, 200); assert.equal(img.body, "PNG1"); assert.equal(img.type, "image/png");
    assert.equal((await get(t.port, "/scimg?p=items/nope.png")).code, 404);
    assert.equal((await get(t.port, "/scimg")).code, 400);
  } finally { t.close(); }
});

test("marks: create via POST, list with index and label_state, kept across reload", async () => {
  const t = await marksServer();
  try {
    const line = { type: "create", project: "proj_a", frame: "items/a b/854_verification.png", name: "Ann", note: "curb too far out",
      shape: { kind: "line", label_id: "L1", category: "curb_road_edge", points: L1_POINTS() } };
    assert.equal((await post(t.port, "/api/marks", json(line), "application/json", { "X-Batch-Review": "0" })).code, 403);
    const a = await post(t.port, "/api/marks", json(line), "application/json");
    assert.equal(a.code, 200); assert.equal(a.d.mark.pc, "127.0.0.1"); assert.equal(a.d.mark.author, "Ann");
    const rect = { type: "create", project: "proj_a", frame: "items/a b/855_verification.png", name: "Bo", note: "missing line",
      shape: { kind: "rect", x: 1, y: 1, w: 5, h: 5 } };
    assert.equal((await post(t.port, "/api/marks", json(rect), "application/json")).code, 200);
    assert.equal((await post(t.port, "/api/marks", json({ ...rect, name: "" }), "application/json")).code, 400);
    assert.equal((await post(t.port, "/api/marks", "{bad", "application/json")).code, 400);
    const list = JSON.parse((await get(t.port, "/api/marks?id=proj_a")).body);
    assert.deepEqual(list.marks.map((m) => [m.index, m.label_state, m.shape.kind]), [[0, "same", "line"], [1, null, "rect"]]);
    assert.ok(fs.existsSync(path.join(t.d, "rv", "reviews.jsonl")));
    await get(t.port, "/api/reload");
    assert.equal(JSON.parse((await get(t.port, "/api/marks?id=proj_a")).body).marks.length, 2);
    assert.equal((await get(t.port, "/api/marks")).code, 400);
  } finally { t.close(); }
});

test("label_state", async () => {
  const t = await marksServer();
  try {
    await post(t.port, "/api/marks", json({ type: "create", project: "proj_a", frame: "items/a b/854_verification.png", name: "Ann",
      note: "x", shape: { kind: "line", label_id: "L1", category: "curb_road_edge", points: L1_POINTS() } }), "application/json");
    const state = async () => { await get(t.port, "/api/reload"); return JSON.parse((await get(t.port, "/api/marks?id=proj_a")).body).marks[0].label_state; };
    assert.equal(await state(), "same");
    t.sc.exp.frames[0].labels[0].poly2d[0].vertices = [[0, 0], [5, 5], [6, 6], [10, 8]];
    assert.equal(await state(), "changed");
    t.sc.exp.frames[0].labels = [];
    assert.equal(await state(), "gone");
  } finally { t.close(); }
});

test("mark on a frame not in the export", async () => {
  const t = await marksServer();
  try {
    await post(t.port, "/api/marks", json({ type: "create", project: "proj_a", frame: "items/old/999.png", name: "Ann", note: "x",
      shape: { kind: "line", label_id: "L1", category: "c", points: [[0, 0], [1, 1]] } }), "application/json");
    const m = JSON.parse((await get(t.port, "/api/marks?id=proj_a")).body).marks[0];
    assert.equal(m.index, null); assert.equal(m.label_state, "gone");
  } finally { t.close(); }
});

test("find_label", async () => {
  const t = await marksServer();
  try {
    assert.deepEqual(JSON.parse((await get(t.port, "/api/find_label?id=proj_a&label=L1")).body), { index: 0 });
    assert.equal((await get(t.port, "/api/find_label?id=proj_a&label=zzz")).code, 404);
  } finally { t.close(); }
});

test("review log warnings reach /api/batches", async () => {
  const t = await marksServer();
  try {
    fs.mkdirSync(path.join(t.d, "rv"), { recursive: true });
    fs.writeFileSync(path.join(t.d, "rv", "reviews.jsonl"), "{oops\n");
    await get(t.port, "/api/reload");
    const bl = JSON.parse((await get(t.port, "/api/batches")).body);
    assert.ok(bl.warnings.some((w) => /reviews\.jsonl:1: skipped/.test(w)), bl.warnings.join("\n"));
  } finally { t.close(); }
});

test("defaults: Scalabel address and task size when the config leaves them out", () => {
  const store = new S.Store({}, fs.mkdtempSync(path.join(os.tmpdir(), "br-def-")));
  assert.equal(store.cfg.scalabel_url, "http://localhost:8686");
  assert.equal(store.cfg.task_size, 50);
  assert.equal(store.cfg.host, "0.0.0.0");
});

test("/scimg passes images only, with nosniff", async () => {
  const t = await marksServer();
  try {
    const ok = await getH(t.port, "/scimg?p=" + encodeURIComponent("items/a b/854_verification.png"));
    assert.equal(ok.code, 200);
    assert.equal((await new Promise((r) => http.get({ host: "127.0.0.1", port: t.port, path: "/scimg?p=" + encodeURIComponent("items/a b/854_verification.png") }, (x) => { x.resume(); r(x.headers); }))) ["x-content-type-options"], "nosniff");
    assert.equal((await get(t.port, "/scimg?p=getProjectNames")).code, 400);
    assert.equal((await get(t.port, "/scimg?p=" + encodeURIComponent("items/x/page.html"))).code, 400);
    assert.equal((await get(t.port, "/scimg?p=" + encodeURIComponent("items/x/evil.svg"))).code, 400);
  } finally { t.close(); }
});

test("page files are re-checked on every load (an update reaches every browser at once)", async () => {
  const t = await marksServer();
  try {
    const head = (p) => new Promise((r) => http.get({ host: "127.0.0.1", port: t.port, path: p }, (x) => { x.resume(); r(x.headers["cache-control"]); }));
    assert.equal(await head("/"), "no-cache");
    assert.equal(await head("/static/app.js"), "no-cache");
    assert.equal(await head("/static/review.js"), "no-cache");
  } finally { t.close(); }
});

test("tool bar: Line, Lasso, Polygon only (Pan, Part, Rect, Circle, Free, Pen, Brush removed)", () => {
  const html = fs.readFileSync(path.join(__dirname, "../static/index.html"), "utf8");
  const tools = [...html.matchAll(/data-tool="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(tools, ["line", "lasso", "poly"]);
});

test("marks: a save larger than 256 KB is refused", async () => {
  const t = await marksServer();
  try {
    const big = { type: "create", project: "proj_a", frame: "items/a b/854_verification.png", name: "Ann", note: "x",
      shape: { kind: "free", closed: true, points: [[0, 0], [4, 0], [4, 4]] }, pad: "x".repeat(300 * 1024) };
    const r = await post(t.port, "/api/marks", json(big), "application/json").catch(() => ({ code: 0 }));
    assert.notEqual(r.code, 200);
    assert.equal(t.store.reviews.marksFor("proj_a").length, 0);
  } finally { t.close(); }
});

test("marks: Scalabel down -> last labels reused; none cached -> labels_known false (no false 'not in project')", async () => {
  const t = await marksServer();
  try {
    await post(t.port, "/api/marks", json({ type: "create", project: "proj_a", frame: "items/a b/854_verification.png", name: "Ann",
      note: "x", shape: { kind: "free", closed: true, points: [[0, 0], [4, 0], [4, 4]] } }), "application/json");
    let v = JSON.parse((await get(t.port, "/api/marks?id=proj_a")).body);
    assert.equal(v.marks[0].index, 0); assert.equal(v.labels_known, true);
    t.sc.calls.down = true;
    for (const e of t.store.live.values()) e.t = 0; // the cache has run out
    v = JSON.parse((await get(t.port, "/api/marks?id=proj_a")).body);
    assert.equal(v.marks[0].index, 0, "the last labels are reused while Scalabel is down");
    assert.equal(v.labels_known, true);
    assert.ok(v.warnings.some((w) => /Scalabel/.test(w)), v.warnings);
    t.store.live.clear();
    v = JSON.parse((await get(t.port, "/api/marks?id=proj_a")).body);
    assert.equal(v.labels_known, false);
  } finally { t.close(); }
});
