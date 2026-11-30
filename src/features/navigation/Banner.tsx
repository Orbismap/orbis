import { distanceParts } from './guide';
import { navAlert, navNotice, navOffRoute, navProgress } from '../../state/navigation';
import { Icon } from '../../ui/icons/Icon';
import { LaneArrow, ManeuverIcon } from './icons';

/** The maneuver banner: arrow and distance, the road (or the sign at a highway exit), the lanes; below it "Dann" and the alerts. */
export function Banner() {
  const p = navProgress.value;
  if (!p) return null;
  const { step, toStep, then } = p;
  const d = distanceParts(toStep);
  const alert = navAlert.value;
  const note = navNotice.value;
  return (
    <div class="nv-top">
      <section class="nv-banner" aria-label="Nächstes Manöver" aria-live="polite">
        <div class="nv-banner-main">
          <div class="nv-banner-sign">
            <ManeuverIcon arrow={step.arrow} />
            {!step.last && (
              <div class="nv-dist num">
                <b>{d.value}</b>
                <small>{d.unit}</small>
              </div>
            )}
          </div>
          <div class="nv-banner-text">
            <span class="nv-banner-title">{step.last ? 'Ziel' : step.title}</span>
            <strong class="nv-banner-road">
              {step.ref && <span class="nv-ref">{step.ref}</span>}
              {step.last ? (step.road || 'erreicht') : step.road || step.title}
            </strong>
            {step.last && <small class="num">in {d.value}{' '}{d.unit}</small>}
          </div>
        </div>
        {step.lanes && (
          <div class="nv-lanes" role="img" aria-label={`Spuren: ${step.lanes.filter((l) => l.valid).length} von ${step.lanes.length} führen zum Manöver`}>
            {step.lanes.map((l, i) => <LaneArrow key={i} lane={l} />)}
          </div>
        )}
      </section>
      {then && (
        <div class="nv-then">
          Dann <ManeuverIcon arrow={then.arrow} size={22} />
        </div>
      )}
      {alert && alert.dist < 800 && (
        <div class="nv-chip nv-chip-warn" role="status">
          <Icon name="camera" size={16} />
          {alert.cam.kind === 'mobile' ? 'Mobile Kontrolle' : 'Blitzer'} in {Math.round(alert.dist / 50) * 50}{' '}m{alert.cam.speed ? ` · ${alert.cam.speed}` : ''}
        </div>
      )}
      {(note || navOffRoute.value) && (
        <div class="nv-chip" data-kind={note?.kind ?? 'info'} role="status">
          {note?.text ?? 'Abseits der Route'}
        </div>
      )}
    </div>
  );
}
