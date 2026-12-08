// The hint tiles for the steps of the street network (`layers/verkehr/strassenmarkierungen.ts`): read on the main thread (a tile is a few KB), for the
// zoom-14 tiles around the part of the network that is sent to the stage. The network is sent when they are there (or known not to be: no hint
// file, a place without), so what the steps get does not depend on the order the tiles came in.
import { AreaTiles } from '../../data/areatiles';
import { decodeHints, hintReader, NO_HINTS, type HintReader, type HintTile } from './hints';

export class StepHintSource extends AreaTiles<HintTile> {
  constructor(reader: HintReader = hintReader()) { super(reader, decodeHints, NO_HINTS); }
}
