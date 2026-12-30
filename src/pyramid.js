// The shape of the Landsat pyramid: its levels, its years and the ground it covers.
import * as zarr from "zarrita";

export const ROOT = "https://data.source.coop/kentstephen/landsat-mosaics-new-england/pyramid_v1";

export async function openPyramid() {
  const store = await zarr.withConsolidatedMetadata(new zarr.FetchStore(ROOT));
  const leafon = await zarr.open.v3((await zarr.open.v3(store, { kind: "group" })).resolve("leafon"), { kind: "group" });
  const time = await zarr.get(await zarr.open.v3(leafon.resolve("0/time"), { kind: "array" }));
  const levels = await Promise.all(leafon.attrs.multiscales.layout.map(async (l) => {
    const a = await zarr.open.v3(leafon.resolve(`${l.asset}/red`), { kind: "array" });
    const [dx, , w, , dy, n] = l["spatial:transform"], [, ny, nx] = a.shape;
    return { dx, dy: Math.abs(dy), w, n, nx, ny, size: a.chunks[1] };
  }));
  const g = levels[0];
  return { levels, years: Array.from(time.data, Number), extent: { w: g.w, n: g.n, e: g.w + g.dx * g.nx, s: g.n - g.dy * g.ny } };
}
