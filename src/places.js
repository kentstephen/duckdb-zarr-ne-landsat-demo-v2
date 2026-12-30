// The town or city and the county around a point, from Overture's divisions as PMTiles,
// found through the Portolan catalog. Shapes come in tile-sized pieces and are used that way.
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

const PORTOLAN = "https://nlebovits.github.io/overture-portolan/divisions/division_area/collection.json";
export const STATES = new Set(["US-ME", "US-NH", "US-VT", "US-MA", "US-CT", "US-RI"]);
// the coarsest tiles that carry each kind
export const KINDS = [{ kind: "locality", label: "Town", z: 10 }, { kind: "county", label: "County", z: 8 }];

// the same file on Overture's own HTTP/2 address: a browser asks S3 for only six pieces at a time
const quick = (href) => href.replace("https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/", "https://tiles.overturemaps.org/");
// Chrome's cache makes requests for parts of one file wait for each other, so it is left out
const pieces = (url) => ({
  getKey: () => url,
  getBytes: async (offset, length, signal) => {
    const r = await fetch(url, { signal, cache: "no-store", headers: { range: `bytes=${offset}-${offset + length - 1}` } });
    if (r.status !== 206) throw new Error(`the boundary tiles answered ${r.status}`);
    return { data: await r.arrayBuffer() };
  },
});
let archive;
const open = () => (archive ??= fetch(PORTOLAN).then((r) => r.json()).then((c) => new PMTiles(pieces(quick(c.links.find((l) => l.rel === "pmtiles").href)))).catch((e) => { archive = null; throw e; }));
const tiles = new Map(), known = new Map();
function tile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!tiles.has(key)) {
    const t = open().then((a) => a.getZxy(z, x, y)).then((r) => {
      const layer = r && new VectorTile(new PbfReader(new Uint8Array(r.data))).layers.division_area, out = [];
      for (let i = 0; i < (layer?.length ?? 0); i++) { const f = layer.feature(i), p = f.properties; if (p.is_land && p.country === "US") out.push({ id: p.id, kind: p.subtype, name: p["@name"], region: p.region, extent: layer.extent, rings: f.loadGeometry() }); }
      return out;
    });
    t.catch(() => tiles.delete(key)); tiles.set(key, t);
  }
  return tiles.get(key);
}
const toTile = (z, lon, lat) => { const n = 2 ** z, s = Math.sin((lat * Math.PI) / 180); return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
const toLon = (z, x) => (x / 2 ** z) * 360 - 180, toLat = (z, y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
const within = (rings, x, y) => { let hit = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit; } return hit; };

export async function placesAt(lon, lat) {
  const found = await Promise.all(KINDS.map(async (k) => {
    const [x, y] = toTile(k.z, lon, lat), tx = Math.floor(x), ty = Math.floor(y);
    const f = (await tile(k.z, tx, ty)).find((f) => f.kind === k.kind && within(f.rings, (x - tx) * f.extent, (y - ty) * f.extent));
    return f ? whole(k, f, tx, ty) : null;
  }));
  return found.filter(Boolean);
}

// follow the shape across tile edges until all of its pieces are here
function whole(k, first, tx, ty) {
  if (known.has(first.id)) return known.get(first.id);
  const job = (async () => {
    const pieces = [], seen = new Set([`${tx}/${ty}`]);
    let next = [[tx, ty]];
    while (next.length) {
      const got = await Promise.all(next.map(async ([x, y]) => [x, y, (await tile(k.z, x, y)).filter((f) => f.id === first.id)]));
      next = [];
      const go = (x, y) => { if (!seen.has(`${x}/${y}`)) { seen.add(`${x}/${y}`); next.push([x, y]); } };
      for (const [x, y, fs] of got) for (const f of fs) {
        pieces.push({ x, y, extent: f.extent, rings: f.rings });
        for (const p of f.rings.flat()) { if (p.x < 0) go(x - 1, y); if (p.x > f.extent) go(x + 1, y); if (p.y < 0) go(x, y - 1); if (p.y > f.extent) go(x, y + 1); }
      }
    }
    return { ...k, id: first.id, name: first.name, region: first.region, pieces, outline: outline(k.z, pieces) };
  })();
  job.catch(() => known.delete(first.id)); known.set(first.id, job);
  return job;
}

// the shape's own edge as lines, without the cuts the tiles make
function outline(z, pieces) {
  const paths = [];
  for (const { x, y, extent: E, rings } of pieces) for (const r of rings) {
    let run = [];
    const end = () => { if (run.length > 1) paths.push(run); run = []; }, at = (px, py) => [toLon(z, x + px / E), toLat(z, y + py / E)];
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1], b = r[i], dx = b.x - a.x, dy = b.y - a.y;
      let t0 = 0, t1 = 1;
      for (const [p, q] of [[-dx, a.x], [dx, E - a.x], [-dy, a.y], [dy, E - a.y]]) { if (p === 0) { if (q < 0) t1 = -1; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p); }
      if (t0 >= t1) { end(); continue; }
      if (!run.length) run.push(at(a.x + t0 * dx, a.y + t0 * dy));
      run.push(at(a.x + t1 * dx, a.y + t1 * dy));
      if (t1 < 1) end();
    }
    end();
  }
  return paths;
}

// the pixels of a pyramid level whose middle is inside: row and column of each
export function pixels(place, g) {
  const rows = [], cols = [], z = place.z; // rows and cols of one pixel share a position
  for (const { x, y, extent: E, rings } of place.pieces) {
    const top = Math.max(0, Math.ceil((g.n - toLat(z, y)) / g.dy - 0.5)), bottom = Math.min(g.ny - 1, Math.ceil((g.n - toLat(z, y + 1)) / g.dy - 0.5) - 1), west = toLon(z, x), width = toLon(z, x + 1) - west;
    for (let row = top; row <= bottom; row++) {
      const v = (toTile(z, 0, g.n - (row + 0.5) * g.dy)[1] - y) * E, cuts = [];
      for (const r of rings) for (let i = 1; i < r.length; i++) { const a = r[i - 1], b = r[i]; if (a.y > v !== b.y > v) cuts.push(a.x + ((v - a.y) * (b.x - a.x)) / (b.y - a.y)); }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const col = (u) => Math.ceil((west + (Math.max(0, Math.min(E, u)) / E) * width - g.w) / g.dx - 0.5);
        for (let c = Math.max(0, col(cuts[i])), e = Math.min(g.nx, col(cuts[i + 1])); c < e; c++) { rows.push(row); cols.push(c); }
      }
    }
  }
  return { rows: Int32Array.from(rows), cols: Int32Array.from(cols) };
}

// every town in the six states, as the pixels each one covers. Tiles are let go as they are used.
export async function allTowns(g, touches) {
  const z = 10, [x0, y0] = toTile(z, -73.75, 47.5).map(Math.floor), [x1, y1] = toTile(z, -66.9, 40.95).map(Math.floor), queue = [], towns = new Map(), town = [], r = [], c = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (touches(toLon(z, x), toLat(z, y + 1), toLon(z, x + 1), toLat(z, y))) queue.push([x, y]);
  const a = await open();
  await Promise.all(Array.from({ length: 32 }, async () => {
    for (let q; (q = queue.pop()); ) {
      const t = await a.getZxy(z, ...q), layer = t && new VectorTile(new PbfReader(new Uint8Array(t.data))).layers.division_area;
      for (let i = 0; i < (layer?.length ?? 0); i++) {
        const f = layer.feature(i), p = f.properties;
        if (p.subtype !== "locality" || !p.is_land || !STATES.has(p.region)) continue;
        if (!towns.has(p.id)) towns.set(p.id, { town: towns.size, name: p["@name"], state: p.region.slice(3) });
        const n = towns.get(p.id).town, m = pixels({ z, pieces: [{ x: q[0], y: q[1], extent: layer.extent, rings: f.loadGeometry() }] }, g);
        for (let k = 0; k < m.rows.length; k++) { town.push(n); r.push(m.rows[k]); c.push(m.cols[k]); }
      }
    }
  }));
  return { towns: [...towns.values()], town: Int32Array.from(town), r: Int32Array.from(r), c: Int32Array.from(c) };
}
