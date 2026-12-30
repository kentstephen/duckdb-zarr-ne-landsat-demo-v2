// The outline work that would hold up the map: which pixels are New England, and which town each one is in.
import { inside } from "./boundary.js";
import { allTowns } from "./places.js";

onmessage = async ({ data: { region, wide, fine } }) => {
  try {
    const rows = [], cols = [];
    for (let r = 0; r < wide.ny; r++) for (let c = 0; c < wide.nx; c++) if (inside(region, wide.w + (c + 0.5) * wide.dx, wide.n - (r + 0.5) * wide.dy)) { rows.push(r); cols.push(c); }
    postMessage({ england: { rows: Int32Array.from(rows), cols: Int32Array.from(cols) } });
    // a tile is worth reading when any of 25 points across it is inside the outline
    const touches = (w, s, e, n) => { for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) if (inside(region, w + ((e - w) * i) / 4, s + ((n - s) * j) / 4)) return true; return false; };
    const all = await allTowns(fine, touches), spots = new Map();
    for (let i = 0; i < all.town.length; i++) { const p = spots.get(all.town[i]); if (p) p.push(i); else spots.set(all.town[i], [i]); }
    // a pixel in the middle of each town, to fly to
    for (const t of all.towns) { const p = spots.get(t.town); if (p) { const k = p[p.length >> 1]; t.at = [fine.w + (all.c[k] + 0.5) * fine.dx, fine.n - (all.r[k] + 0.5) * fine.dy]; } }
    postMessage({ towns: all }, [all.town.buffer, all.r.buffer, all.c.buffer]);
  } catch (e) { postMessage({ error: String(e?.message ?? e) }); }
};
