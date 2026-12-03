# Fixtures: elevation and bridge pieces of Berlin-Mitte

Test input for the solver (`determinism.test.ts`, read by `testkit.ts`): the Liebknechtbrücke (13.4026, 52.5191) and the ground around it. The
vector tiles for the base's own test of the source are in `src/features/bruecken3d/fixtures/`.

- `<x>-<y>.dem.gz`: the nine zoom-14 elevation tiles x 8800 to 8802, y 5372 to 5374 (the ones the vector tiles are of). Source
  `https://tiles.mapterhorn.com/14/<x>/<y>.webp` (Terrarium, 512 px), downloaded 2026-12-02. webp is not decoded in node, so each tile was decoded
  once into centimetres as Int16 (little endian, 512 x 512, row by row), gzipped: about 100 KB a tile. A centimetre is finer than the
  Terrarium's 4 mm steps matter for a deck. Made with `node make-elevation.mjs <download dir> <this dir>` (needs python3 with Pillow); the
  download dir holds the `.webp` files as served.
- `liebknecht-samples.json`: the pieces of the Liebknechtbrücke as `startBridgeSource` publishes them from the nine vector tiles (both
  carriageways, the sidewalks: one group, with what is under them and the roads that go on from their ends). Written by
  `WRITE_SAMPLES=1 pnpm exec vitest run src/features/bruecken3d/determinism.test.ts`; written again when the source's output changes.
- `liebknecht-samples-hinted.json`: the same pieces with what the OSM hint tiles say of them (`hints`: the outline of the structure, its structure;
  the tiles are `src/features/bruecken3d/fixtures/hints/`). Written by the same command. The solver's hint tests read it.
