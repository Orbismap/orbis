import { modeForBasemap } from '../../map/basemaps';
import { activeBasemap } from '../../state/view';
import { Icon } from '../../ui/icons/Icon';
import { tipProps } from '../../ui/tip-state';
import { startWalk } from './controller';
import './walk.css';

/** Rail button, only on the Erkunden map. */
export function WalkButton() {
  if (modeForBasemap(activeBasemap.value) !== 'erkunden') return null;
  return (
    <div class="cap rail-cap">
      <button type="button" class="railbtn walk-open" aria-label="Auf der Karte laufen" onClick={() => startWalk()} {...tipProps('Laufen', undefined, 'left')}>
        <Icon name="gamepad" size={20} />
      </button>
    </div>
  );
}
