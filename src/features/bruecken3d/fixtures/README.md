# Fixtures: vector tiles of Berlin-Mitte

The nine OpenFreeMap zoom-14 tiles around the Liebknechtbrücke (13.4026, 52.5191): x 8800 to 8802, y 5372 to 5374. Test input for
the bridge source (`determinism.test.ts`), read by `testkit.ts`.

- Source: `https://tiles.openfreemap.org/planet/<version>/14/<x>/<y>.pbf` (the address in the TileJSON at `OFM_URL`, version
  `20261122_124456_pt`), downloaded 2026-12-02. OpenStreetMap data, (c) OpenStreetMap contributors (ODbL).
- Only the layers `transportation`, `water` and `waterway` are kept (what `decodeTile` reads), copied byte for byte, gzipped: 28 to 34 KB a tile.
- Made with `node make-tiles.mjs <download dir> <this dir>`; the download dir holds the tiles as served (decompressed).
