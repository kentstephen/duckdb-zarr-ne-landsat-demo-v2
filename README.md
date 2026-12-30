# New England forest change, 2000 to 2026

A map of 27 years of Landsat over New England that runs entirely in the browser. DuckDB, with the duckdb-zarr extension, reads the satellite data straight from cloud storage. There is no server.

**Live: https://kentstephen.github.io/duckdb-zarr-ne-landsat-demo-v2/**

- True color, or false color showing the change in NBR (the burn index) since 2000: blue for gain, orange for loss.
- Click any town for charts of that town and its county, against New England as a whole.
- A table of the towns with the biggest NBR gains and losses, by state.

NBR goes up with more green forest and down where trees are cut, burned or cleared. Changes compare the middle of the last three years with the middle of 2000 to 2002. Some years have bad images in places, so one long bar on its own is often not real change.

## Keys

| Key | Does |
| --- | --- |
| [ and ] | Year before, year after |
| B | Blink between 2000 and 2026 |
| V | True color or false color |
| L | Place names |
| N and P | Next and previous town in the table |
| C | Fold the charts |
| I | Fold the credits |
| X | Whole region |
| F | Full screen |

## Run it

```
npm install
npm run dev
```

Then open http://localhost:5180.

## Data

- Landsat: USGS, via Planetary Computer, as a [Zarr pyramid on Source Cooperative](https://source.coop/kentstephen/landsat-mosaics-new-england)
- Towns and counties: Overture Maps, as PMTiles found through the Portolan catalog
- State lines: US Census TIGER
- Base map: CARTO, OpenStreetMap

## License

MIT, see `LICENSE`. The one exception is `public/zarr.duckdb_extension.wasm`, a build of duckdb-zarr, which keeps its own license in `public/LICENSE-duckdb-zarr.txt`. The data keeps its providers' terms.
