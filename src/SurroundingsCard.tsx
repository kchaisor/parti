import { MAX_RADIUS_M, RADIUS_STEP_M, STAND_IN_HEIGHT_M } from './lib/surroundings';
import type { Surroundings } from './useSurroundings';

const buildings = (n: number) => `${n} ${n === 1 ? 'building' : 'buildings'}`;

function summary({ radiusM, loading, shown, unknown, surveys }: Surroundings): string {
  if (!radiusM) return 'Off. Slide to show the buildings around the lot.';
  if (loading) return 'Loading buildings…';
  if (!shown) return `No buildings mapped within ${radiusM} m.`;
  const heights = unknown ? ` ${unknown === shown ? 'None has a height on record, so all are' : `The ${unknown} in grey ${unknown === 1 ? 'has' : 'have'} no height on record and ${unknown === 1 ? 'is' : 'are'}`} drawn ${STAND_IN_HEIGHT_M} m tall.` : '';
  const measured = surveys.map(({ name, count }) => ` ${count} measured by the ${name} survey.`).join('');
  return `${buildings(shown)} shown.${measured}${heights}`;
}

/** `incomplete` when part of the basemap failed to load. */
export function SurroundingsCard({ surroundings, incomplete }: { surroundings: Surroundings; incomplete: boolean }) {
  const { radiusM, setRadiusM } = surroundings;
  return (
    <section className="card" aria-label="Surrounding buildings" data-testid="surroundings-card">
      <label className="slide">
        <span className="slide-head">
          <strong>Surrounding buildings</strong>
          <output data-testid="surroundings-radius">{radiusM ? `${radiusM} m` : 'Off'}</output>
        </span>
        <input
          type="range"
          aria-label="How far around the lot to show buildings"
          aria-valuetext={radiusM ? `${radiusM} metres` : 'Off'}
          data-testid="surroundings-slider"
          min={0}
          max={MAX_RADIUS_M}
          step={RADIUS_STEP_M}
          value={radiusM}
          onChange={(e) => setRadiusM(Number(e.target.value))}
        />
      </label>
      <p className="muted" role="status" data-testid="surroundings-summary">
        {summary(surroundings)}
      </p>
      {surroundings.surveysFailed && radiusM > 0 && <p className="error">The council's measured heights failed to load, so these are OpenStreetMap's.</p>}
      {incomplete && radiusM > 0 && <p className="error">Part of the basemap failed to load, so some buildings may be missing.</p>}
    </section>
  );
}
