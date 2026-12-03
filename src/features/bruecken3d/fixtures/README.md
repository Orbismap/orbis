# Fixtures: vector tiles of Berlin-Mitte

The nine OpenFreeMap zoom-14 tiles around the Liebknechtbrücke (13.4026, 52.5191): x 8800 to 8802, y 5372 to 5374. Test input for
the bridge source (`determinism.test.ts`), read by `testkit.ts`.

- Source: `https://tiles.openfreemap.org/planet/<version>/14/<x>/<y>.pbf` (the address in the TileJSON at `OFM_URL`, version
  `20261122_124456_pt`), downloaded 2026-12-02. OpenStreetMap data, (c) OpenStreetMap contributors (ODbL).
- Only the layers `transportation`, `water` and `waterway` are kept (what `decodeTile` reads), copied byte for byte, gzipped: 28 to 34 KB a tile.
- Made with `node make-tiles.mjs <download dir> <this dir>`; the download dir holds the tiles as served (decompressed).

## `hints/`: the hint tiles of the same nine places

The OSM hint tiles (`brunnel.pmtiles` of the data repo, pull request "brunnel", zoom 14; layers `bridge_lines`, `bridge_areas`, `steps`) for the
same x 8800 to 8802, y 5372 to 5374, as `<x>-<y>.pbf.gz`: the tile as the archive holds it, decompressed and gzipped again (1 to 3 KB a tile). Read by
`testkit.ts` (`fixtureTiles('on')`) and the hint tests. OpenStreetMap data, (c) OpenStreetMap contributors (ODbL). The archive itself is not committed.

- Made with `node make-hints.mjs <brunnel.pmtiles> hints` from a local copy of the archive (the test build of Berlin, 231 KB, as the data repo's
  workflow `osm-tiles` makes it). It reads the nine tiles with the `pmtiles` package (run it from the repository, so that the package is found).
- The Liebknechtbrücke is the outline `w339201206` (`structure=beam`, layer 2) in tile 8801/5373; the tiles also hold the outlines and steps around it.
- After a new hint file: made again, then `WRITE_SAMPLES=1 pnpm exec vitest run src/features/bruecken3d/determinism.test.ts` writes the pieces with
  their hints for the solver's tests (`src/pro/bruecken/fixtures/liebknecht-samples-hinted.json`).
