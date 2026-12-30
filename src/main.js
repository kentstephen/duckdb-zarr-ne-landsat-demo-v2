import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import maplibregl from "maplibre-gl";
import { COORDINATE_SYSTEM } from "@deck.gl/core";
import { BitmapLayer } from "@deck.gl/layers";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { loadShapes } from "./boundary.js";
import { change, changed, cursor, lines, middle, sign, versus, yearAt } from "./charts.js";
import { measure, rankTowns, startDB } from "./db.js";
import { pixels, placesAt, STATES } from "./places.js";
import { openPyramid, ROOT } from "./pyramid.js";
import { LIMITS, makeTiles } from "./tiles.js";

const $ = (id) => document.getElementById(id);
const say = (text) => { $("status").textContent = text; };

const map = new maplibregl.Map({
  container: "map", style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  center: [-70.3, 44.2], zoom: 6, minZoom: 5, maxZoom: 14, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
});
map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation();
const loaded = new Promise((ok) => map.once("load", ok));
Promise.all([openPyramid(), loadShapes(ROOT), loaded]).then((r) => begin(...r), (e) => say(`The Landsat data did not load: ${e.message}. Reload to try again.`));

function begin(pyramid, { region, outline, borders }) {
  const edges = [...outline, ...borders];
  const { years, extent } = pyramid, wide = () => innerWidth > 820;
  const home = (duration) => map.fitBounds([[extent.w, extent.s], [extent.e, extent.n]], { duration, padding: wide() ? { left: 24, right: $("panel").classList.contains("closed") ? 24 : $("panel").offsetWidth + 36, top: 24, bottom: 36 } : { left: 10, right: 10, top: 10, bottom: innerHeight * 0.55 } });
  home(0);
  let t = years.length - 1, picked = []; // the town and county last clicked

  // the part of the map with data in it
  const view = () => {
    const m = map.getBounds();
    const b = { w: Math.max(m.getWest(), extent.w), e: Math.min(m.getEast(), extent.e), s: Math.max(m.getSouth(), extent.s), n: Math.min(m.getNorth(), extent.n) };
    return b.e > b.w && b.n > b.s ? b : null;
  };

  // ---- the picture ----
  for (const l of map.getStyle().layers) if (l.id.startsWith("boundary_") || ["landcover", "landuse", "park"].includes(l["source-layer"])) map.setLayoutProperty(l.id, "visibility", "none"); // the outline stands in for the borders, and green space would read as data
  // lines are the base map's own kind, which smooths their edges; the picture goes in under them
  const collect = (list) => ({ type: "FeatureCollection", features: list.map(([coordinates, properties]) => ({ type: "Feature", properties, geometry: { type: "MultiLineString", coordinates } })) });
  const round = { "line-join": "round", "line-cap": "round" };
  map.addSource("edges", { type: "geojson", data: collect([[edges, {}]]) }); map.addSource("places", { type: "geojson", data: collect([]) });
  map.addLayer({ id: "edges", type: "line", source: "edges", layout: round, paint: { "line-width": 1.25 } });
  map.addLayer({ id: "places", type: "line", source: "places", layout: { ...round, "line-sort-key": ["get", "width"] }, paint: { "line-width": ["get", "width"], "line-color": ["get", "color"] } });
  // the base map's own names, lifted over the picture and the lines
  const names = map.getStyle().layers.filter((l) => l.type === "symbol" && map.getLayoutProperty(l.id, "visibility") !== "none").map((l) => l.id);
  for (const id of names) {
    map.moveLayer(id);
    if (id === "housenumber") continue; // left invisible, as the base map has it
    // dark letters with a white edge read on the forest and on the pale map alike
    map.setPaintProperty(id, "text-color", /water/.test(id) ? "#2f5668" : "#262c32"); map.setPaintProperty(id, "text-halo-color", "rgba(255, 255, 255, .92)"); map.setPaintProperty(id, "text-halo-width", 1.5);
  }
  let named = true;
  function setNames(on) { named = on; for (const id of names) map.setLayoutProperty(id, "visibility", on ? "visible" : "none"); $("labels").setAttribute("aria-pressed", String(on)); }
  $("labels").addEventListener("click", () => setNames(!named));
  let drawn = "";
  function drawLines() {
    const list = [...picked].reverse().map((p) => [p.outline, { width: { county: 2, locality: 3.5 }[p.kind], color: `rgb(${edge(p).slice(0, 3)})` }]);
    const key = `${falseColor} ${picked.map((p) => p.id)} ${list.map(([, q]) => q.color)}`;
    if (key === drawn) return; // nothing about the lines has changed
    drawn = key;
    map.setPaintProperty("edges", "line-color", falseColor ? "rgb(35, 35, 40)" : "rgba(240, 242, 244, .9)");
    map.getSource("places").setData(collect(list));
  }
  const overlay = new MapboxOverlay({ interleaved: true, layers: [] });
  map.addControl(overlay);
  let queued = false, falseColor = false, settle = 0;
  const tiles = makeTiles(pyramid, () => repaint(), (e) => { console.warn(e); say("Some of the picture did not load. Move the map to try again."); });
  const now = () => { const b = view(); if (!b) return null; const m = map.getBounds(), level = tiles.level((m.getEast() - m.getWest()) / map.getContainer().clientWidth); return { level, cells: tiles.cover(level, b), mode: falseColor ? "change" : "color" }; };
  // ask for tiles once the map rests, so a zoom does not load the levels it passes through
  function load() { const v = now(); if (v) tiles.want(v.mode, v.level, [...new Set([t, years.length - 1, 0])], v.cells); } // both ends last, ready to blink between
  // an outline takes the color of its place's own average change, stronger the larger it is
  function edge(p) {
    const r = results.get(p.id), v = r ? moved(r.nbr) : null;
    if (v == null || Math.abs(v) < 0.005) return falseColor ? [35, 35, 40, 255] : [255, 255, 255, 255];
    const [weak, strong] = v > 0 ? [[91, 143, 208], [31, 95, 168]] : [[224, 123, 28], [168, 82, 0]], u = falseColor ? Math.min(1, Math.abs(v) / 0.05) : 0;
    return [...weak.map((c, i) => Math.round(c + (strong[i] - c) * u)), 255];
  }
  const before = new Map(); // what each place on screen showed last, kept up while another year of it loads
  function paint() {
    queued = false;
    const v = now(), layers = [], held = [];
    let ready = 0;
    if (v) for (const c of v.cells) {
      const spot = `${v.mode}/${v.level}/${c.cy}/${c.cx}`, got = tiles.get(v.mode, v.level, t, c);
      if (got) { ready++; before.set(spot, { ...got, t }); }
      const show = got ?? (before.has(spot) ? tiles.get(v.mode, v.level, before.get(spot).t, c) : null);
      if (!show) continue;
      held.push(show.key);
      layers.push(new BitmapLayer({ id: spot, beforeId: "edges", image: show.image, bounds: c.bounds, _imageCoordinateSystem: COORDINATE_SYSTEM.LNGLAT, textureParameters: { minFilter: "linear", magFilter: "nearest" } }));
    }
    if (before.size > 400) before.clear();
    tiles.hold(held);
    const far = v && LIMITS[v.level].toFixed(2);
    if (v && falseColor) { $("thin").textContent = `loss, \u2212${far}`; $("thick").textContent = `gain, +${far}`; }
    if (v) document.body.dataset.picture = `${v.mode} ${years[t]} level ${v.level}, ${ready} of ${v.cells.length} tiles`;
    drawLines();
    // the county, then the town on top and heavier
    overlay.setProps({ layers });
  }
  const repaint = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  const reload = () => { clearTimeout(settle); settle = setTimeout(load, 90); };

  // ---- the numbers, from duckdb-zarr ----
  const REST = 6;     // the whole region is one chunk a year here
  const ENOUGH = 300; // pixels that make a steady average
  // the coarsest pixels that still give a place enough of them; levels under 3 are bundled in large files
  const fit = (p) => { for (let l = REST; ; l--) { const m = pixels(p, pyramid.levels[l]); if (m.rows.length >= ENOUGH || l === 3) return [l, m]; } };
  let england = null, clicks = 0, waiting = null;
  const results = new Map(); // by Overture id
  // the outlines are worked through in a worker, so the map stays free while they load
  const outlines = (() => {
    const w = new Worker(new URL("./towns-worker.js", import.meta.url), { type: "module" }), out = {}, settle = {};
    for (const k of ["england", "towns"]) { out[k] = new Promise((ok, no) => (settle[k] = { ok, no })); out[k].catch(() => {}); }
    w.onmessage = ({ data }) => { if (data.error) for (const k in settle) settle[k].no(new Error(data.error)); for (const k in settle) if (data[k]) settle[k].ok(data[k]); if (data.towns || data.error) w.terminate(); };
    w.postMessage({ region, wide: pyramid.levels[REST], fine: pyramid.levels[5] });
    return out;
  })();
  startDB().then(async () => {
    say("Reading 27 years of New England to compare with");
    england = (await measure(ROOT, REST, pyramid.levels[REST], years, await outlines.england)).nbr;
    say("Click the map for any town.");
    if (waiting) choose(waiting);
    list().catch((e) => { console.warn(e); $("townsNote").textContent = `The town list did not load: ${e.message}`; });
  }).catch((e) => say(`The numbers could not start: ${e.message}. Reload to try again.`));

  // ---- the towns that changed the most, all measured in one query ----
  const PAGE = 8, table = { way: "gain", state: "", page: 0, rows: [], all: [], at: null };
  async function list() {
    const level = 5, g = pyramid.levels[level];
    const all = await outlines.towns;
    table.all = (await rankTowns(ROOT, level, g, years, all)).map((q) => ({ ...all.towns[q.town], change: q.change }));
    $("townsNote").textContent = `since ${years[0]}`;
    $("towns").classList.add("in");
    filter();
  }
  function filter() {
    const up = table.way === "gain";
    table.rows = table.all.filter((q) => (up ? q.change > 0 : q.change < 0) && (!table.state || q.state === table.state));
    if (!up) table.rows.reverse();
    table.page = 0; fill();
  }
  function fill() {
    const { rows, page } = table, pages = Math.max(1, Math.ceil(rows.length / PAGE)), most = Math.abs(rows[0]?.change ?? 1);
    for (const b of document.querySelectorAll("[data-way]")) b.setAttribute("aria-pressed", String(b.dataset.way === table.way));
    for (const b of document.querySelectorAll("[data-state]")) b.setAttribute("aria-pressed", String(b.dataset.state === table.state));
    $("rows").replaceChildren(...rows.slice(page * PAGE, (page + 1) * PAGE).map((q, i) => {
      const make = (tag, text, name) => { const e = document.createElement(tag); if (text) e.textContent = text; if (name) e.className = name; return e; };
      const b = make("button", "", "town"), name = make("span", q.name), bar = make("i", "", q.change < 0 ? "fell" : "rose");
      if (!table.state) name.append(make("small", ` ${q.state}`));
      b.type = "button"; bar.style.width = `${(100 * Math.abs(q.change)) / most}%`; b.setAttribute("aria-pressed", String(q === table.at));
      b.append(make("em", String(page * PAGE + i + 1)), name, bar, make("b", sign(q.change)));
      b.addEventListener("click", () => visit(q));
      return b;
    }));
    $("pageOut").textContent = rows.length ? `${page * PAGE + 1} to ${Math.min(rows.length, (page + 1) * PAGE)} of ${rows.length.toLocaleString()}` : "";
    $("pager").hidden = !rows.length;
    if (!rows.length) { const e = document.createElement("p"); e.className = "note"; e.textContent = `No town in ${STATE[table.state] ?? "New England"} ${table.way === "gain" ? "gained" : "lost"} on average since ${years[0]}.`; $("rows").append(e); }
    $("pagePrev").disabled = page === 0; $("pageNext").disabled = page >= pages - 1;
    const i = rows.indexOf(table.at);
    $("step").hidden = i < 0; $("stepOut").textContent = `${(i + 1).toLocaleString()} of ${rows.length.toLocaleString()} in ${table.way}${table.state ? `, ${table.state}` : ""}`;
    $("stepPrev").disabled = i <= 0; $("stepNext").disabled = i >= rows.length - 1;
  }
  function visit(q) {
    table.at = q; table.page = Math.floor(table.rows.indexOf(q) / PAGE); fill();
    map.flyTo({ center: q.at, zoom: 10, duration: 1200, padding: wide() ? { right: $("panel").offsetWidth, left: 0, top: 0, bottom: 0 } : { bottom: innerHeight * 0.5, left: 0, right: 0, top: 0 } });
    choose(q.at);
  }
  const step = (d) => { const q = table.rows[table.rows.indexOf(table.at) + d]; if (q && (table.at || d > 0)) visit(q); };
  for (const b of document.querySelectorAll("[data-way]")) b.addEventListener("click", () => { table.way = b.dataset.way; filter(); });
  for (const b of document.querySelectorAll("[data-state]")) b.addEventListener("click", () => { table.state = b.dataset.state; filter(); });
  $("pagePrev").addEventListener("click", () => { table.page--; fill(); }); $("pageNext").addEventListener("click", () => { table.page++; fill(); });
  $("stepPrev").addEventListener("click", () => step(-1)); $("stepNext").addEventListener("click", () => step(1));

  async function choose(at) {
    if (!england) { waiting = at; say("Starting DuckDB. Your click is next."); return; }
    const mine = ++clicks, current = () => mine === clicks;
    say("Finding the town and county");
    let found;
    try { found = await placesAt(...at); } catch (e) { if (current()) say(`The Overture boundaries did not load: ${e.message}. Click again to retry.`); return; }
    if (!current()) return;
    if (!found.length || !STATES.has(found.at(-1).region)) { clear(); return; }
    picked = found;
    if (table.at && at !== table.at.at) { table.at = null; fill(); } // a click on the map leaves the list
    repaint(); show();
    // the town first
    const before = performance.now();
    for (const p of found) {
      if (!results.has(p.id)) {
        say(`Reading 27 years of ${p.name}`);
        try {
          const [l, m] = fit(p), r = await measure(ROOT, l, pyramid.levels[l], years, m, current);
          if (r) results.set(p.id, r);
        } catch (e) { if (current()) say(`${p.name} did not load: ${e.message}`); return; }
      }
      if (!current()) return;
      show();
    }
    document.body.dataset.took = `${((performance.now() - before) / 1000).toFixed(1)} s`;
    say("Click the map for another place.");
  }
  // nothing picked: the outlines go and the card is back to New England and its table
  function clear() {
    clicks++; waiting = null; picked = []; table.at = null;
    $("name").textContent = "New England"; $("coords").textContent = ""; $("body").removeAttribute("aria-busy");
    if (table.all.length) fill();
    if (england) say("Click the map for any town.");
    repaint(); show(); read();
  }
  map.on("click", ({ lngLat: { lng, lat } }) => {
    if (lng < extent.w || lng > extent.e || lat < extent.s || lat > extent.n) clear(); // off the picture: no need to look it up
    else choose([lng, lat]);
  });
  map.getCanvas().style.cursor = "crosshair";

  // ---- the card: the town, with its county beside it ----
  // how far a place has moved since 2000 to 2002, beyond what New England moved
  const since = (v) => { const start = middle(v.slice(0, 3)); return v.map((x) => (x == null || start == null ? null : x - start)); };
  const gaps = (r) => { const a = since(r.nbr), b = since(england); return a.map((x, i) => (x == null ? null : x - b[i])); };
  const moved = (v) => { const now = middle(v.slice(-3)), then = middle(v.slice(0, 3)); return now == null || then == null ? null : now - then; };
  const STATE = { ME: "Maine", NH: "New Hampshire", VT: "Vermont", MA: "Massachusetts", CT: "Connecticut", RI: "Rhode Island" };
  function show() {
    $("panel").classList.toggle("empty", !picked.length);
    if (!picked.length) return;
    const [p, county] = picked, r = results.get(p.id);
    $("name").textContent = p.name;
    $("coords").textContent = [county?.name, STATE[p.region.slice(3)]].filter(Boolean).join(", ");
    $("body").toggleAttribute("aria-busy", !r);
    if (r) {
      const total = r.steps.reduce((x, y) => x + y, 0) || 1, pct = (from, to) => Math.round((100 * r.steps.slice(from, to).reduce((x, y) => x + y, 0)) / total);
      $("share").textContent = `Clear loss on ${pct(0, 8)}% of it, clear gain on ${pct(12, 20)}%`; // NBR down or up by a tenth or more
    }
    $("keys").replaceChildren(...picked.map((q) => { const s = document.createElement("span"), i = document.createElement("i"); i.className = q === p ? "" : "county"; s.append(i, q.name); return s; }));
    draw(); read(); repaint();
  }
  function draw() {
    const [p, county] = picked, r = p && results.get(p.id), c = county && results.get(county.id);
    if (!p || !$("versus").clientWidth) return; // folded away: drawn when it opens
    if (r) { versus($("versus"), years, gaps(r), c && gaps(c)); changed($("changed"), r.steps); } else for (const id of ["versus", "changed"]) $(id).replaceChildren();
    const ready = [p, county].filter((q) => q && results.has(q.id)).map((q) => ({ ...results.get(q.id), kind: q === p ? "" : "county", on: q === p }));
    if (ready.length) lines($("lines"), years, ready); else $("lines").replaceChildren();
    change($("change"), [...picked.map((q) => ({ name: q.name, on: q === p, value: results.has(q.id) ? moved(results.get(q.id).nbr) : null })), { name: "New England", value: moved(england) }]);
  }
  function read() {
    $("year").textContent = years[t]; $("tintYear").textContent = years[t];
    $("yearPrev").disabled = t === 0; $("yearNext").disabled = t === years.length - 1;
    const p = picked[0], r = p && results.get(p.id), g = r ? gaps(r)[t] : null;
    $("vs").textContent = !r ? "" : g == null ? "no clear image" : `${sign(g)} in ${years[t]}`;
    $("density").textContent = r?.nbr[t] == null ? "" : `${r.nbr[t].toFixed(2)} in ${years[t]}`;
    for (const b of document.querySelectorAll(".bar")) b.classList.toggle("on", Number(b.dataset.year) === years[t]);
    if (p) cursor($("lines"), years, years[t]);
  }
  function setYear(i) { i = Math.max(0, Math.min(years.length - 1, i)); if (i !== t) { t = i; repaint(); reload(); } read(); }
  for (const svg of [$("versus"), $("lines")]) for (const type of ["pointermove", "pointerdown"]) svg.addEventListener(type, (e) => setYear(yearAt(years, svg.clientWidth, e.clientX - svg.getBoundingClientRect().left)));
  new ResizeObserver(() => { draw(); read(); }).observe($("body"));

  // ---- moving, keys, sizes ----
  // a pan needs no work here; tiles are swapped only when the level or the set in view changes
  let seen = "";
  map.on("move", () => { const v = now(), k = v && `${v.level}/${v.cells.map((c) => `${c.cy}.${c.cx}`)}`; if (k !== seen) { seen = k; repaint(); } });
  map.on("moveend", () => { repaint(); reload(); });
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
  function setFalse(on) {
    falseColor = on; $("tint").hidden = !on;
    for (const b of document.querySelectorAll("[data-false]")) b.setAttribute("aria-pressed", String((b.dataset.false === "true") === on));
    repaint(); load();
  }
  for (const b of document.querySelectorAll("[data-false]")) b.addEventListener("click", () => setFalse(b.dataset.false === "true"));
  // to the last year, or from there back to the first
  const blink = () => setYear(t === years.length - 1 ? 0 : years.length - 1);
  $("blink").addEventListener("click", blink);
  $("yearPrev").addEventListener("click", () => setYear(t - 1)); $("yearNext").addEventListener("click", () => setYear(t + 1));
  const fold = () => { const closed = $("panel").classList.toggle("closed"); $("fold").setAttribute("aria-expanded", String(!closed)); $("fold").setAttribute("aria-label", closed ? "Open the chart" : "Close the chart"); $("fold").title = `${closed ? "Open" : "Close"} the chart (C)`; };
  $("fold").addEventListener("click", fold);
  const credits = (on = $("creditText").hidden) => { $("creditText").hidden = !on; $("info").setAttribute("aria-expanded", String(on)); };
  $("info").addEventListener("click", () => credits()); credits(wide()); // a phone starts with them folded
  $("full").addEventListener("click", full); $("home").addEventListener("click", () => home(600));
  document.addEventListener("fullscreenchange", () => map.resize());
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "[" || k === "]") setYear(t + (k === "]" ? 1 : -1)); else if (k === "f") full(); else if (k === "x") home(600); else if (k === "b") blink(); else if (k === "l") setNames(!named); else if (k === "i") credits(); else if (k === "n") step(1); else if (k === "p") step(-1); else if (k === "c") fold(); else if (k === "v") setFalse(!falseColor);
  });
  // luma keeps the canvas size from when deck attached; tell it when the map resizes
  map.on("resize", () => { const c = map.getCanvas(); overlay._deck?.device?.canvasContext?._framebuffer?.resize([c.width, c.height]); repaint(); });
  setFalse(false); read();
}
