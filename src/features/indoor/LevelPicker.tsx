// The levels of a venue as a column of buttons at the right edge, the highest on top, with a line beside it saying what the shown level is.
import { Segmented } from '../../ui/Segmented';
import type { LevelNames } from './levelnames';
import { levelName, levelTitle } from './levels';
import './levels.css';

export interface LevelPickerProps {
  levels: readonly number[];
  names: ReadonlyMap<number, LevelNames>;
  level: number;
  pick(level: number): void;
}

export function LevelPicker({ levels, names, level, pick }: LevelPickerProps) {
  const caption = names.get(level)?.caption;
  return (
    <div class="innen-levels">
      <div class="innen-caption" role="status">
        <strong>{levelTitle(level)}</strong>
        {caption && <span>{caption}</span>}
      </div>
      <Segmented
        class="innen-column"
        aria-label="Etage"
        value={String(level)}
        onChange={(v) => pick(Number(v))}
        options={[...levels].reverse().map((l) => ({
          value: String(l),
          label: names.get(l)?.ref ?? levelName(l),
          title: [levelTitle(l), names.get(l)?.caption].filter(Boolean).join(' · '),
        }))}
      />
    </div>
  );
}
