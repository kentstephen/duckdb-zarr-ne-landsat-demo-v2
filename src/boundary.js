// The six states dissolved into one outline, and the borders between them, from the dataset's own boundary file.
import { asyncBufferFromUrl, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";

export async function loadShapes(root) {
  const file = await asyncBufferFromUrl({ url: root.replace(/\/[^/]+$/, "/supplemental/tiger_states.parquet") });
  const rows = await parquetReadObjects({ file, columns: ["kind", "name", "geometry"], compressors });
  // every eighth vertex is plenty for telling what is inside
  const thin = (r) => (r.length < 60 ? r : r.filter((_, i) => i % 8 === 0 || i === r.length - 1));
  const shapes = rows.map(({ kind, name, geometry: g }) => ({ kind, name, outline: (g.type === "Polygon" ? [g.coordinates] : g.coordinates).flat() }));
  for (const s of shapes) s.rings = s.outline.map(thin);
  const { rings, outline } = shapes.find((s) => s.kind === "new_england");
  return { region: rings, outline, borders: shared(shapes.filter((s) => s.kind !== "new_england").map((s) => s.outline)) };
}

// the edges two states have in common, each once, joined into lines
export function shared(states) {
  const edge = (a, b) => { const p = `${a[0]},${a[1]}`, q = `${b[0]},${b[1]}`; return p < q ? `${p} ${q}` : `${q} ${p}`; };
  const owner = new Map(), lines = [];
  states.forEach((rings, s) => {
    for (const r of rings) {
      let run = [];
      for (let i = 1; i < r.length; i++) {
        const k = edge(r[i - 1], r[i]), first = owner.get(k);
        if (first === undefined) owner.set(k, s);
        if (first !== undefined && first !== s) { if (!run.length) run.push(r[i - 1]); run.push(r[i]); } else if (run.length) { lines.push(run); run = []; }
      }
      if (run.length) lines.push(run);
    }
  });
  return lines;
}

export function inside(rings, x, y) {
  let hit = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
