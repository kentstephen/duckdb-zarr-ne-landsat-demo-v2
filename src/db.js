// DuckDB-Wasm with the duckdb-zarr extension: a place's NBR, year by year and pixel by pixel.
// The extension is a development build that DuckDB has not signed, and is served next to this page.
import * as duckdb from "@duckdb/duckdb-wasm";
import engine from "@duckdb/duckdb-wasm/dist/duckdb-base.wasm?url";
import engineWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-base.worker.js?url";
import { tableFromArrays } from "apache-arrow";

const HOLD = 160;  // chunk files kept in DuckDB's memory between reads, up to half a megabyte each: 80 MB at most
const SLICE = 3;   // years read at once; DuckDB's memory grows to its largest read and never shrinks
let db, conn;
export async function startDB() {
  db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(engineWorker, { type: "module" }));
  await db.instantiate(engine);
  await db.open({ allowUnsignedExtensions: true });
  conn = await db.connect();
  await conn.query("SET memory_limit = '400MB'");
  await conn.query(`LOAD '${new URL("zarr.duckdb_extension.wasm", document.baseURI).href}'`);
}

// DuckDB would read one file after another. They are fetched side by side here and handed to it
// under their own addresses, so read_zarr finds each one in memory, and only the first time costs.
const held = new Map(); // address: the promise of it being there
async function hand(root, level, g, when, w) {
  const need = [], years = [...when];
  for (const band of ["nir", "swir2"]) for (const t of years) for (let y = Math.floor(w.y0 / g.size); y * g.size <= w.y1; y++) for (let x = Math.floor(w.x0 / g.size); x * g.size <= w.x1; x++) need.push(`${root}/leafon/${level}/${band}/c/${t}/${y}/${x}`);
  const one = async (u) => {
    const r = await fetch(u);
    if (r.status === 404) return; // the store leaves out chunks with no data
    if (!r.ok) throw new Error(`the store answered ${r.status}`);
    await db.registerFileBuffer(u, new Uint8Array(await r.arrayBuffer()));
  };
  const jobs = need.map((u) => { let j = held.get(u); if (j) held.delete(u); else { j = one(u); j.catch(() => held.delete(u)); } held.set(u, j); return j; });
  await Promise.all(jobs);
}
// between places, the oldest files go
async function trim() { for (const [u, j] of [...held]) { if (held.size <= HOLD) break; await j.catch(() => {}); held.delete(u); await db.dropFile(u).catch(() => {}); } }

const readSQL = (root, level, g, w, from, to) => `INSERT INTO px
SELECT year, r, c, ((nir - swir2) / (nir + swir2))::FLOAT AS nbr
FROM (
  SELECT time::INT AS year, r, c,
         nir * 0.0000275 - 0.2 AS nir, swir2 * 0.0000275 - 0.2 AS swir2
  FROM read_zarr('${root}',
    group_path := 'leafon/${level}',
    bounds := [['time', '${from}', '${to}'],
               ['y', '${(g.n - (w.y1 + 1) * g.dy).toFixed(5)}', '${(g.n - w.y0 * g.dy).toFixed(5)}'],
               ['x', '${(g.w + w.x0 * g.dx).toFixed(5)}', '${(g.w + (w.x1 + 1) * g.dx).toFixed(5)}']]) p
  JOIN place ON place.r = round((${g.n} - p.y) / ${g.dy} - 0.5)::INT
            AND place.c = round((p.x - ${g.w}) / ${g.dx} - 0.5)::INT
  WHERE p.nir > 0 AND p.swir2 > 0  -- 0 is no data
)
WHERE nir > 0.1                    -- leaves water out`;
const YEARLY = "SELECT year, avg(nbr) AS nbr, count(*)::INT AS pixels FROM px GROUP BY year";
// each pixel's middle value of the last three years minus that of the first three, in steps of 0.05
const CHANGED = `SELECT least(9, greatest(-10, floor(d / 0.05)))::INT AS step, count(*)::INT AS pixels
FROM (SELECT median(nbr) FILTER (WHERE year >= (SELECT max(year) - 2 FROM px))
           - median(nbr) FILTER (WHERE year <= 2002) AS d FROM px GROUP BY r, c)
WHERE d IS NOT NULL GROUP BY step`;

// one place at a time
let line = Promise.resolve();
export function measure(root, level, g, years, { rows, cols }, wanted = () => true) {
  const job = line.then(async () => {
    if (!wanted() || !rows.length) return null;
    const span = (a) => { let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };
    const [y0, y1] = span(rows), [x0, x1] = span(cols), w = { x0, x1, y0, y1 };
    await conn.query("DROP TABLE IF EXISTS place");
    await conn.insertArrowTable(tableFromArrays({ r: rows, c: cols }), { name: "place" });
    await conn.query("CREATE OR REPLACE TABLE px (year INTEGER, r INTEGER, c INTEGER, nbr FLOAT)");
    const slices = []; for (let i = 0; i < years.length; i += SLICE) slices.push([...years.keys()].slice(i, i + SLICE));
    for (let i = 0; i < slices.length; i++) {
      const s = slices[i];
      await hand(root, level, g, s, w);
      if (i + 1 < slices.length) hand(root, level, g, slices[i + 1], w).catch(() => {}); // the next years come down while these are read
      if (!wanted()) return null;
      await conn.query(readSQL(root, level, g, w, years[s[0]], years[s.at(-1)]));
    }
    const got = new Map((await conn.query(YEARLY)).toArray().map((r) => [r.year, r])), most = Math.max(0, ...[...got.values()].map((r) => r.pixels));
    const steps = Array(20).fill(0);
    for (const r of (await conn.query(CHANGED)).toArray()) steps[r.step + 10] = r.pixels;
    // a year that saw less than half of the place says nothing about it
    return { level, steps, nbr: years.map((y) => { const r = got.get(y); return r && r.pixels >= most / 2 ? r.nbr : null; }) };
  });
  line = job.catch(() => {}).then(trim);
  return job;
}

// every town at once: how much each one's pixels changed between the first three years and the last three.
// The middle of three values is their sum less the smallest and the largest, much quicker than median().
const RANK = (root, level, g, from, to) => {
  const read = (a, b, late) => `SELECT ${late} AS late, round((${g.n} - y) / ${g.dy} - 0.5)::INT AS r, round((x - ${g.w}) / ${g.dx} - 0.5)::INT AS c,
         nir * 0.0000275 - 0.2 AS nir, swir2 * 0.0000275 - 0.2 AS swir2
  FROM read_zarr('${root}', group_path := 'leafon/${level}', bounds := [['time', '${a}', '${b}']])
  WHERE nir > 10910 AND swir2 > 0  -- 0 is no data, and nir under a tenth is water`;
  const mid = (late) => `(sum(v) FILTER (WHERE late = ${late}) - min(v) FILTER (WHERE late = ${late}) - max(v) FILTER (WHERE late = ${late}))`;
  return `WITH px AS (
  ${read(from, from + 2, 0)}
  UNION ALL
  ${read(to - 2, to, 1)}
),
moved AS (
  SELECT town, r, c, ${mid(1)} - ${mid(0)} AS d
  FROM (SELECT town, r, c, late, (nir - swir2) / (nir + swir2) AS v FROM px JOIN town_px USING (r, c))
  GROUP BY town, r, c HAVING count(*) = 6
),
towns AS (
  SELECT town, avg(d) AS change FROM moved GROUP BY town HAVING count(*) >= 25  -- about 6 square miles
)
SELECT town, change FROM towns ORDER BY change DESC`;
};
export async function rankTowns(root, level, g, years, { town, r, c }) {
  await hand(root, level, g, [0, 1, 2, years.length - 3, years.length - 2, years.length - 1], { x0: 0, x1: g.nx - 1, y0: 0, y1: g.ny - 1 });
  const job = line.then(async () => {
    await conn.query("DROP TABLE IF EXISTS town_px");
    await conn.insertArrowTable(tableFromArrays({ town, r, c }), { name: "town_px" });
    return (await conn.query(RANK(root, level, g, years[0], years.at(-1)))).toArray().map((q) => q.toJSON());
  });
  line = job.catch(() => {}).then(trim);
  return job;
}
