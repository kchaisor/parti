import type { Dispatch } from 'react';
import { CORE_RISE_M, CORRIDOR_M, CROSS_VENTILATION, homeSize, premisesSize } from './lib/sketch/apartmentRules';
import { AccessChoice, LayoutControls } from './LayoutControls';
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

const PREMISES = [
  { use: 'shops', word: 'shop', kinds: ['shop'] },
  { use: 'offices', word: 'office', kinds: ['office'] },
  { use: 'townhouses', word: 'townhouse', kinds: ['town2', 'town3'] },
] as const;

function Table({ of, wall, rows }: { of: string; wall: string; rows: { number: number; type: string; areaM2: number; wallM: number }[] }) {
  return (
    <details>
      <summary>Each {of}</summary>
      <table>
        <thead>
          <tr>
            <th>No.</th>
            <th>Type</th>
            <th>Area</th>
            <th>{wall}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.number}>
              <td>{r.number}</td>
              <td>{r.type}</td>
              <td>{m2(r.areaM2)}</td>
              <td>{m1(r.wallM)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function Floor({ plan, streetDeg }: { plan: FloorPlan; streetDeg: number | null }) {
  const [stored, spare] = [true, false].map((storage) => plan.spare.reduce((sum, s) => sum + (s.storage === storage ? s.areaM2 : 0), 0));
  const liftCores = plan.cores.filter((c) => c.lifts.length > 0).length;
  const wings = plan.wings.filter((w) => !w.link);
  const parts = PREMISES.map((p) => ({ ...p, units: plan.premises.filter((u) => (p.kinds as readonly string[]).includes(u.kind)) })).filter((p) => p.units.length);
  const inside = plan.homes.length > 0 || plan.uses.includes('offices');
  const counts = [...(plan.homes.length || !parts.length ? [counted(plan.homes.length, 'apartment')] : []), ...parts.map((p) => counted(p.units.length, p.word))];
  return (
    <div className="floor" data-testid="floor-plan">
      <div className="floor-head">
        <strong>{floorRange(plan)}</strong>
        <span>
          {counts.join(', ')}
          {plan.from === plan.to || plan.uses.includes('townhouses') ? '' : ' each'}
        </span>
      </div>
      {(inside || !parts.length) &&
        wings.map((w, i) =>
          w.loading === 'none' && parts.length ? null : (
            <p key={i} data-loading={w.loading}>
              {wings.length > 1 ? `Corridor ${i + 1}: ` : ''}
              <strong>{LOADING[w.loading]}</strong>, wing {m1(w.depthM)} deep{w.twin ? ', one of a pair with lifts, stairs and storage between' : ''}
            </p>
          ),
        )}
      <p>
        {counted(plan.cores.length, 'fire stair')}, {counted(plan.cores.reduce((n, c) => n + c.lifts.length, 0), 'lift')}
        {liftCores > 1 && plan.homes.length > 0 ? ` in ${liftCores} places, about ${Math.round(plan.homes.length / liftCores)} homes to each` : ''}
      </p>
      {parts
        .filter((p) => p.use !== 'offices')
        .map(({ use, word, units }) => {
          const onStreet = units.filter((p) => p.facingDeg.some((d) => facesStreet(d, streetDeg))).length;
          return (
            <p key={use} data-testid="on-street">
              Each {word} has its own door to the outside{use === 'townhouses' ? ' and its own stair between its 2 floors' : ''}.
              {streetDeg !== null && ` ${onStreet} of ${units.length} on the street side.`}
            </p>
          );
        })}
      {stored >= 1 && <p data-testid="stored">{m2(stored)} for storage and services, where no window reaches.</p>}
      {spare >= 1 && <p>{m2(spare)} left over{parts.length ? ' on each floor.' : ': too far from a window or too small for a home.'}</p>}
      {plan.homes.length > 0 && !plan.escapes && <p className="error">Some front doors are too far from a fire stair. Check the escape paths by hand.</p>}
      {plan.homes.length > 0 && <Table of="apartment" wall="Window wall" rows={plan.homes.map((h) => ({ number: h.number, type: homeSize(h.kind).short, areaM2: h.areaM2, wallM: h.windowWallM }))} />}
      {parts.map((p) => (
        <Table key={p.use} of={p.word} wall="Outside wall" rows={p.units.map((u) => ({ number: u.number, type: premisesSize(u.kind).short, areaM2: u.areaM2, wallM: u.frontageM }))} />
      ))}
    </div>
  );
}

export type Dispatcher = Dispatch<Extract<SketchAction, { type: 'setEntrances' | 'setPlaces' | 'setAccess' | 'setMix' }>>;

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
  const { plan, shown, setShown, floor, tallest, setFloor, roof, arranging } = props;
  if (plan.kind === 'none') {
    return (
      <div className="apartments" data-testid="apartments">
        <h3>Apartments</h3>
        <p className="muted" data-testid="apartments-none">
          {plan.reason}
        </p>
        {props.layout?.access && <AccessChoice layout={props.layout} dispatch={props.dispatch} />}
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
        {PREMISES.map(({ use, word }) =>
          stats[use] ? (
            <div key={use}>
              <dt>{`${word[0].toUpperCase()}${word.slice(1)}s`}</dt>
              <dd data-testid={use}>{stats[use]}</dd>
            </div>
          ) : null,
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
          <dt>{plan.access === 'stairs' ? 'Landing' : 'Corridor'}</dt>
          <dd>{m1(CORRIDOR_M)}</dd>
        </div>
        {stats.homes > 0 && (
          <div>
            <dt>Air from 2 sides</dt>
            <dd data-testid="cross-ventilated">{Math.floor(stats.crossVentilated * 100 + 1e-6)}%</dd>
          </div>
        )}
      </dl>
      {stats.homes > 0 && stats.crossVentilated < CROSS_VENTILATION.share - 1e-6 && (
        <p className="muted" data-testid="vent-short">
          Victoria asks for {CROSS_VENTILATION.share * 100}% of homes with air from two sides. More corners would help: a notch, a courtyard or a shorter wing.{plan.access === 'corridor' ? ' So would homes around stairs, if the wings are slim enough.' : ''}
        </p>
      )}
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
      {shown && (
        <div className="cut" role="group" aria-label="Floor shown">
          <button type="button" aria-label={roof ? 'Lift the roof off' : 'Lift a floor off'} data-testid="floor-down" disabled={!roof && floor <= 1} onClick={() => setFloor(roof ? tallest : floor - 1)}>
            −
          </button>
          <span aria-live="polite" data-testid="floor-shown">
            {roof ? 'Roof on' : `Showing floor ${floor} of ${tallest}`}
          </span>
          <button type="button" aria-label={floor >= tallest ? 'Put the roof back' : 'Put a floor back'} data-testid="floor-up" disabled={roof || (arranging && floor >= tallest)} onClick={() => setFloor(floor + 1)}>
            +
          </button>
        </div>
      )}
      <Entrances {...props} />
      <LayoutControls {...props} homes={stats.homes} />
      {[...plan.floors].reverse().map((f) => (
        <Floor key={f.from} plan={f} streetDeg={props.streetDeg} />
      ))}
      <p className="muted">
        A test fit, not a design. Room widths are Victoria&apos;s. Stair distances are from the National Construction Code, before any sprinkler allowance. Apartment, townhouse, shop, office, corridor, lift and stair sizes are Parti&apos;s guesses. Stairs and lifts are drawn {m1(CORE_RISE_M)} above the roof, also a guess, and Height leaves that out. Parking and balconies are not drawn. Check that the zone allows each use.
      </p>
    </div>
  );
}
