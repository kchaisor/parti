import type { Dispatch } from 'react';
import { CORRIDOR_M, groundUseProblem, homeSize, premisesSize, type GroundUse } from './lib/sketch/apartmentRules';
import { LayoutControls } from './LayoutControls';
import type { FloorPlan } from './lib/sketch/apartments';
import type { SketchAction } from './lib/sketch/state';
import { facesStreet, flipped, withEndsOpen, withOneMore } from './lib/sketch/entrances';
import { apartmentStats, floorRange } from './lib/sketch/apartmentStats';
import type { Position } from './lib/geo';
import { HOME_COLOURS, PREMISES_COLOURS } from './theme';
import type { Apartments } from './useApartments';

const m2 = (v: number) => `${Math.round(v).toLocaleString('en-AU')} m²`;
const m1 = (v: number) => `${v.toFixed(1)} m`;
const LOADING = { double: 'Double loaded', single: 'Single loaded', none: 'No homes fit' } as const;
const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sizes = (low: number, high: number) => (Math.round(low) === Math.round(high) ? m2(low) : `${Math.round(low)}–${m2(high)}`);

const SWATCHES = { ...HOME_COLOURS, ...PREMISES_COLOURS };

/** Shops or townhouses at the bottom of the building. */
function PremisesFloor({ plan, streetDeg }: { plan: FloorPlan; streetDeg: number | null }) {
  const word = plan.use === 'mixed' ? 'shop' : 'townhouse';
  const n = plan.premises.length;
  const onStreet = plan.premises.filter((p) => p.facingDeg.some((d) => facesStreet(d, streetDeg))).length;
  const spare = plan.spare.reduce((sum, s) => sum + s.areaM2, 0);
  return (
    <div className="floor" data-testid="floor-plan">
      <div className="floor-head">
        <strong>{floorRange(plan)}</strong>
        <span>{counted(n, word)}</span>
      </div>
      {n === 0 && <p className="error">No {word} fits here.</p>}
      {n > 0 && <p>Each has its own door to the outside{plan.use === 'townhouses' ? ' and its own stair between its 2 floors' : ''}.</p>}
      {n > 0 && streetDeg !== null && (
        <p data-testid="on-street">
          {onStreet} of {n} on the street side.{onStreet < n ? ' The rest open to the side or back of the lot.' : ''}
        </p>
      )}
      {spare >= 1 && <p>{m2(spare)} left over on each floor.</p>}
      {n > 0 && (
        <details>
          <summary>Each {word}</summary>
          <table>
            <thead>
              <tr>
                <th>No.</th>
                <th>Type</th>
                <th>Area</th>
                <th>Outside wall</th>
              </tr>
            </thead>
            <tbody>
              {plan.premises.map((p, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{premisesSize(p.kind).short}</td>
                  <td>{m2(p.areaM2)}</td>
                  <td>{m1(p.frontageM)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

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

export type Dispatcher = Dispatch<Extract<SketchAction, { type: 'setEntrances' | 'setGroundUse' | 'setPlaces' | 'setMix' }>>;

const USES: { use: GroundUse; label: string; about: string }[] = [
  { use: 'apartments', label: 'Apartments', about: 'Apartments, as on the floors above.' },
  { use: 'mixed', label: 'Mixed use', about: 'Shops or offices on the ground floor, apartments above. Check that the zone allows them.' },
  { use: 'townhouses', label: 'Townhouses', about: 'Two-storey townhouses on the bottom 2 floors, apartments above.' },
];

function Ground({ plan, groundUse, useProblem, shown, floor, tallest, setFloor, dispatch }: Apartments & { dispatch: Dispatcher }) {
  if (plan.kind !== 'ok') return null;
  const lowest = plan.ground.lowestStoreys;
  const problems = USES.map(({ use }) => groundUseProblem(use, lowest, tallest));
  return (
    <fieldset className="ground" data-testid="ground-use">
      <legend>Ground floor</legend>
      <div className="uses">
        {USES.map(({ use, label }, i) => (
          <label key={use}>
            <input type="radio" name="ground-use" checked={groundUse === use} disabled={!!problems[i] && groundUse !== use} onChange={() => dispatch({ type: 'setGroundUse', use })} />
            {label}
          </label>
        ))}
      </div>
      {useProblem ? <p className="error">{useProblem} Apartments are shown for now.</p> : <p className="muted">{USES.find((u) => u.use === groundUse)!.about}</p>}
      {problems.map((p, i) => p && USES[i].use !== groundUse && <p key={i} className="muted">{p}</p>)}
      {shown && tallest > 1 && (
        <button type="button" data-testid="see-ground" onClick={() => setFloor(floor === 1 ? tallest : 1)}>
          {floor === 1 ? 'Put all floors back' : 'See the ground floor plan'}
        </button>
      )}
    </fieldset>
  );
}

function Entrances({ plan, entrances, picked, shut, dispatch }: Apartments & { dispatch: Dispatcher }) {
  if (plan.kind !== 'ok') return null;
  const set = (to: Position[] | null) => to && dispatch({ type: 'setEntrances', entrances: to });
  const ends = withEndsOpen(plan, entrances, picked);
  const more = withOneMore(plan, entrances);
  return (
    <div className="entrances" data-testid="entrances">
      <div className="floor-head">
        <strong>{entrances.length === 1 ? 'Entrance' : 'Entrances'}</strong>
        <span className="muted">{picked ? 'your choice' : "Parti's pick, move me"}</span>
      </div>
      <ul>
        {entrances.map((e, i) => (
          <li key={i}>
            <span>
              {e.name}
              {e.street ? ', to the street' : ''}
              {e.kind === 'side' ? ', by a lobby' : ''}
            </span>
            <button type="button" data-testid="entrance-flip" aria-label={`Flip ${e.name}`} onClick={() => set(flipped(plan, entrances, i))}>
              Flip
            </button>
            {entrances.length > 1 && (
              <button type="button" data-testid="entrance-remove" aria-label={`Remove ${e.name}`} onClick={() => set(entrances.filter((_, j) => j !== i).map((o) => o.door))}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {shut && <p className="error">Part of the building has no way in. Add an entrance there.</p>}
      <div className="row">
        {ends && (
          <button type="button" data-testid="entrance-ends" onClick={() => set(ends)}>
            Open both ends
          </button>
        )}
        {more && (
          <button type="button" data-testid="entrance-add" onClick={() => set(more)}>
            Add entrance
          </button>
        )}
      </div>
      <p className="muted">Or drag an arrow to any wall.</p>
    </div>
  );
}

/** The side bar's account of how the building breaks into apartments. */
export function ApartmentsView(props: Apartments & { dispatch: Dispatcher }) {
  const { plan, shown, setShown, floor, tallest, setFloor } = props;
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
        {plan.floors[0].use === 'townhouses' && (
          <div>
            <dt>Townhouses</dt>
            <dd data-testid="townhouses">{stats.townhouses}</dd>
          </div>
        )}
        {plan.floors[0].use === 'mixed' && (
          <div>
            <dt>Shops</dt>
            <dd data-testid="shops">{stats.shops}</dd>
          </div>
        )}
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
            <span className="swatch" style={{ background: SWATCHES[r.kind][0] }} aria-hidden="true" />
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
      <Ground {...props} />
      <Entrances {...props} />
      <LayoutControls {...props} homes={stats.homes} />
      {[...plan.floors].reverse().map((f) =>
        f.use === 'apartments' ? <Floor key={f.from} plan={f} /> : <PremisesFloor key={f.from} plan={f} streetDeg={props.streetDeg} />,
      )}
      <p className="muted">
        A test fit, not a design. Room widths are Victoria&apos;s. Stair distances are from the National Construction Code, before any sprinkler allowance. Apartment, townhouse, shop, corridor, lift and stair sizes are Parti&apos;s guesses. Parking and balconies are not drawn.
      </p>
    </div>
  );
}
