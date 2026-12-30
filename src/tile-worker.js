// Tiles as pixels, worked out off the page's main thread. One tile is one chunk of the store.
import * as zarr from "zarrita";
import { ROOT } from "./pyramid.js";
import { LIMITS } from "./tiles.js";

const HOLD = 110; // NBR tiles kept, half a megabyte each: 55 MB at most
const NONE = -32768;
// blue for gain through white to orange for loss, 257 steps
const STOPS = ["1f5fa8", "5b8fd0", "a9c5e8", "f2f2f2", "f4b46b", "e07b1c", "a85200"].map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
const RAMP = new Uint8Array(257 * 3).map((_, i) => { const p = (Math.floor(i / 3) / 256) * 6, k = Math.min(5, Math.floor(p)); return Math.round(STOPS[k][i % 3] + (STOPS[k + 1][i % 3] - STOPS[k][i % 3]) * (p - k)); });
const QUIET = 0.2; // share of the scale, either side of zero, left at the middle color
// surface reflectance 0 to 0.30, square root stretch
const LUT = new Uint8Array(65536).map((_, dn) => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, (dn * 0.0000275 - 0.2) / 0.3)))));

const store = zarr.withConsolidatedMetadata(new zarr.FetchStore(ROOT)), arrays = new Map();
const chunk = (level, band, at) => {
  const key = `leafon/${level}/${band}`;
  if (!arrays.has(key)) { const a = store.then((s) => zarr.open.v3(zarr.root(s).resolve(key), { kind: "array" })); a.catch(() => arrays.delete(key)); arrays.set(key, a); }
  return arrays.get(key).then((a) => a.getChunk(at)).then((c) => c.data);
};

// NBR times 10,000 for one year; the raw bands are let go at once
const density = new Map();
function year(level, t, cy, cx) {
  const key = `${level}/${t}/${cy}/${cx}`;
  let job = density.get(key);
  if (job) { density.delete(key); density.set(key, job); return job; }
  job = Promise.all([chunk(level, "nir", [t, cy, cx]), chunk(level, "swir2", [t, cy, cx])]).then(([N, S]) => {
    const out = new Int16Array(N.length).fill(NONE);
    for (let i = 0; i < N.length; i++) { const n = N[i] * 0.0000275 - 0.2, s = S[i] * 0.0000275 - 0.2; if (n > 0.1 && S[i]) out[i] = Math.round((10000 * (n - s)) / (n + s)); } // the rest is water or no data
    return out;
  });
  job.catch(() => density.delete(key));
  density.set(key, job);
  for (const old of density.keys()) { if (density.size <= HOLD) break; density.delete(old); }
  return job;
}

// the middle of the three years around this one, less the middle of the first three
async function change(level, t, cy, cx, last) {
  const c = Math.max(1, Math.min(last - 1, t)), [a, b, d, e, f, g] = await Promise.all([0, 1, 2, c - 1, c, c + 1].map((y) => year(level, y, cy, cx)));
  const px = new Uint8ClampedArray(a.length * 4), limit = LIMITS[level] * 10000;
  const mid = (p, q, r) => Math.max(Math.min(p, q), Math.min(Math.max(p, q), r));
  for (let i = 0, o = 0; i < a.length; i++, o += 4) {
    if (a[i] === NONE || b[i] === NONE || d[i] === NONE || e[i] === NONE || f[i] === NONE || g[i] === NONE) continue;
    const v = mid(e[i], f[i], g[i]) - mid(a[i], b[i], d[i]), u = Math.sign(v) * Math.max(0, (Math.min(1, Math.abs(v) / limit) - QUIET) / (1 - QUIET)), k = Math.round((1 - u) * 128) * 3;
    px[o] = RAMP[k]; px[o + 1] = RAMP[k + 1]; px[o + 2] = RAMP[k + 2]; px[o + 3] = 255;
  }
  return px;
}
async function color(level, t, cy, cx) {
  const [R, G, B] = await Promise.all(["red", "green", "blue"].map((b) => chunk(level, b, [t, cy, cx]))), px = new Uint8ClampedArray(R.length * 4);
  for (let i = 0, o = 0; i < R.length; i++, o += 4) if (R[i]) { px[o] = LUT[R[i]]; px[o + 1] = LUT[G[i]]; px[o + 2] = LUT[B[i]]; px[o + 3] = 255; }
  return px;
}

onmessage = async ({ data: { key, mode, level, t, cy, cx, size, last } }) => {
  try {
    const px = await (mode === "change" ? change(level, t, cy, cx, last) : color(level, t, cy, cx));
    const image = await createImageBitmap(new ImageData(px, size, size));
    postMessage({ key, image }, [image]);
  } catch (e) { postMessage({ key, error: String(e?.message ?? e) }); }
};
