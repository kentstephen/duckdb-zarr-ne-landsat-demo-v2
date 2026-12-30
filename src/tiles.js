// The picture as tiles, always at the level that suits the zoom. A tile that is not ready is not drawn:
// nothing coarser stands in for it.
const KEEP = 50, AT_ONCE = 4; // tiles kept, a megabyte each, and how many are worked on together

// how far the false color scale reaches at each level. Coarser pixels average change away, so they need
// less; fixed for a level, so a color means the same thing as the map moves
export const LIMITS = [0.27, 0.25, 0.23, 0.18, 0.14, 0.11, 0.1, 0.1];

export function makeTiles({ levels, years }, onready, onerror) {
  const done = new Map(), flying = new Set(), failed = new Map(), worker = new Worker(new URL("./tile-worker.js", import.meta.url), { type: "module" });
  let queue = [], using = new Set();
  function pump() {
    while (flying.size < AT_ONCE && queue.length) { const j = queue.shift(); if (done.has(j.key) || flying.has(j.key)) continue; flying.add(j.key); worker.postMessage(j); }
  }
  worker.onmessage = ({ data: { key, image, error } }) => {
    flying.delete(key);
    if (image) done.set(key, image); else { failed.set(key, (failed.get(key) ?? 0) + 1); onerror(error); }
    for (const [k, old] of done) { if (done.size <= KEEP) break; if (!using.has(k)) { done.delete(k); old.close(); } }
    pump(); onready();
  };
  const job = (mode, level, t, cy, cx) => ({ key: `${mode}/${level}/${t}/${cy}/${cx}`, mode, level, t, cy, cx, size: levels[level].size, last: years.length - 1 });
  return {
    // the coarsest level whose pixels are about a screen pixel or smaller
    level(degreesPerPixel) { let l = 0; while (l < levels.length - 1 && levels[l + 1].dx <= 1.25 * degreesPerPixel) l++; return l; },
    cover(level, b) {
      const g = levels[level], w = g.dx * g.size, h = g.dy * g.size, out = [], in_ = (v, n) => Math.max(0, Math.min(Math.ceil(n / g.size) - 1, v));
      for (let cy = in_(Math.floor((g.n - b.n) / h), g.ny); cy <= in_(Math.floor((g.n - b.s) / h), g.ny); cy++) for (let cx = in_(Math.floor((b.w - g.w) / w), g.nx); cx <= in_(Math.floor((b.e - g.w) / w), g.nx); cx++) out.push({ cy, cx, bounds: [g.w + cx * w, g.n - (cy + 1) * h, g.w + (cx + 1) * w, g.n - cy * h] });
      return out;
    },
    get(mode, level, t, { cy, cx }) { const k = `${mode}/${level}/${t}/${cy}/${cx}`, image = done.get(k); if (image) { done.delete(k); done.set(k, image); } return image && { key: k, image }; },
    // what is on screen now, so it is not let go
    hold(keys) { using = new Set(keys); },
    // most urgent first; whatever still waits from before is dropped
    want(mode, level, times, cells) {
      queue = times.flatMap((t) => cells.map((c) => job(mode, level, t, c.cy, c.cx))).filter((j) => !done.has(j.key) && !flying.has(j.key) && (failed.get(j.key) ?? 0) < 3);
      pump();
    },
    held: () => done.size,
  };
}
