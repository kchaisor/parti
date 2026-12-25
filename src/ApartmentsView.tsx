import { CORRIDOR_M, homeSize } from './lib/sketch/apartmentRules';
import type { FloorPlan } from './lib/sketch/apartments';
import { apartmentStats, floorRange } from './lib/sketch/apartmentStats';
import { HOME_COLOURS } from './theme';
import type { Apartments } from './useApartments';

const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;
const m1 = (v: number) => `${v.toFixed(1)} m`;
const LOADING = { double: 'Double loaded', single: 'Single loaded', none: 'No homes fit' } as const;
const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sizes = (low: number, high: number) => (Math.round(low) === Math.round(high) ? m2(low) : `${Math.round(low)}–${m2(high)}`);

function Floor({ plan }: { plan: FloorPlan }) {
  const spare = plan.spare.reduce((sum, s) => sum + s.areaM2, 0);
  return (
    <div className="floor" data-testid="floor-plan">
      <div className="floor-head">
        <strong>{floorRange(plan)}</strong>
        <span>
          {counted(plan.homes.length, 'apartment')}
          {plan.from === plan.to ? '' : ' each'}
        </span>
      </div>
      {plan.wings.map((w, i) => (
        <p key={i} data-loading={w.loading}>
          {plan.wings.length > 1 ? `Wing ${i + 1}: ` : ''}
          <strong>{LOADING[w.loading]}</strong>, {m1(w.depthM)} deep
        </p>
      ))}
      <p>
        {counted(plan.cores.length, 'fire stair')}, {counted(plan.cores.reduce((n, c) => n + c.lifts.length, 0), 'lift')}
      </p>
      {spare >= 1 && <p>{m2(spare)} left over: too far from a window or too small for a home.</p>}
      {!plan.escapes && <p className="error">Some front doors are too far from a fire stair. Check the escape paths by hand.</p>}
      <details>
        <summary>Each apartment</summary>
        <table>
          <thead>
            <tr>
              <th>No.</th>
              <th>Type</th>
              <th>Area</th>
              <th>Window wall</th>
            </tr>
          </thead>
          <tbody>
            {plan.homes.map((h, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{homeSize(h.kind).short}</td>
                <td>{m2(h.areaM2)}</td>
                <td>{m1(h.windowWallM)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** The side bar's account of how the building breaks into apartments. */
export function ApartmentsView({ plan, shown, setShown, floor, tallest, setFloor }: Apartments) {
  if (plan.kind === 'none') {
    return (
      <div className="apartments" data-testid="apartments">
        <h3>Apartments</h3>
        <p className="muted" data-testid="apartments-none">
          {plan.reason}
        </p>
      </div>
    );
  }
  const stats = apartmentStats(plan.floors);
  return (
    <div className="apartments" data-testid="apartments">
      <div className="apartments-head">
        <h3>Apartments</h3>
        <label>
          <input type="checkbox" data-testid="apartments-shown" checked={shown} onChange={(e) => setShown(e.target.checked)} />
          Show in building
        </label>
      </div>
      <dl className="stats">
        <div>
          <dt>Apartments</dt>
          <dd data-testid="homes">{stats.homes}</dd>
        </div>
        <div>
          <dt>Net area</dt>
          <dd data-testid="net-area">{m2(stats.netM2)}</dd>
        </div>
        <div>
          <dt>Net to gross</dt>
          <dd data-testid="efficiency">{Math.round(stats.efficiency * 100)}%</dd>
        </div>
        <div>
          <dt>Lifts</dt>
          <dd data-testid="lifts">{plan.lifts}</dd>
        </div>
        <div>
          <dt>Fire stairs</dt>
          <dd data-testid="stairs">{plan.stairs}</dd>
        </div>
        <div>
          <dt>Corridor</dt>
          <dd>{m1(CORRIDOR_M)}</dd>
        </div>
      </dl>
      <ul className="mix" data-testid="mix">
        {stats.mix.map((r) => (
          <li key={r.kind}>
            <span className="swatch" style={{ background: HOME_COLOURS[r.kind][0] }} aria-hidden="true" />
            <span>{r.label}</span>
            <span>{sizes(r.smallestM2, r.largestM2)}</span>
            <strong>{r.count}</strong>
          </li>
        ))}
      </ul>
      {shown && tallest > 1 && (
        <div className="cut" role="group" aria-label="Floor shown">
          <button type="button" aria-label="Lift a floor off" data-testid="floor-down" disabled={floor <= 1} onClick={() => setFloor(floor - 1)}>
            −
          </button>
          <span aria-live="polite" data-testid="floor-shown">
            Showing floor {floor} of {tallest}
          </span>
          <button type="button" aria-label="Put a floor back" data-testid="floor-up" disabled={floor >= tallest} onClick={() => setFloor(floor + 1)}>
            +
          </button>
        </div>
      )}
      {[...plan.floors].reverse().map((f) => (
        <Floor key={f.from} plan={f} />
      ))}
      <p className="muted">
        A test fit, not a design. Room widths are Victoria&apos;s. Stair distances are from the National Construction Code, before any sprinkler allowance. Apartment, corridor, lift and stair sizes are Parti&apos;s guesses. Lobby, parking and balconies are not
        drawn.
      </p>
    </div>
  );
}
