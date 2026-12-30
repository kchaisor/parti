import { useState, type Dispatch } from 'react';
import type { PolygonGeometry, Position } from './lib/geo';
import { footingOf, type Ground } from './lib/ground';
import { isSplit } from './lib/sketch/blocks';
import type { DesignAction } from './lib/sketch/design';
import { footingsOf } from './lib/sketch/levels';
import { slopeSplit } from './lib/sketch/slopeSplit';
import type { Closed } from './lib/sketch/state';
import type { GroundState } from './useGround';

interface Props {
  state: GroundState;
  parcel: PolygonGeometry;
  /** The building being worked on, once drawn. */
  building: Closed | null;
  dispatch: Dispatch<DesignAction>;
  onRetry: () => void;
}

const m1 = (v: number) => v.toFixed(1);
const outerOf = (g: PolygonGeometry) => (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => (p as number[][][])[0])) as Position[][];

/** Whether the building steps down the slope, and where. */
function Steps({ building, ground, dispatch }: { building: Closed; ground: Ground; dispatch: Dispatch<DesignAction> }) {
  /** The outline Parti last tried to step and found best on one level. */
  const [bestLevel, setBestLevel] = useState<Position[] | null>(null);
  const busy = !!building.pull || !!building.drag;
  const recut = () => {
    const split = slopeSplit(building, ground);
    setBestLevel(split ? null : building.ring);
    if (split) dispatch({ type: 'setStepped', on: true, split });
  };
  // Cuts that are already there are the person's, or suit the apartments, so they stay.
  const turn = (on: boolean) => (on && !isSplit(building.split) ? recut() : dispatch({ type: 'setStepped', on }));
  return (
    <>
      <label>
        <input type="checkbox" data-testid="stepped" checked={!!building.stepped} disabled={busy} onChange={(e) => turn(e.target.checked)} /> Step blocks down the slope
      </label>
      {isSplit(building.split) && (
        <button type="button" data-testid="step-recut" disabled={busy} onClick={recut}>
          Split again to suit the slope
        </button>
      )}
      {bestLevel === building.ring && (
        <p className="muted" role="status">
          Parti finds no split that suits this ground better. You can still split it by hand, then tick the box.
        </p>
      )}
    </>
  );
}

/** What the ground on the map is made from, and how the building sits on it. */
export function GroundView({ state, parcel, building, dispatch, onRetry }: Props) {
  if (state.state === 'loading') return <p className="muted">Shaping the ground from contours…</p>;
  if (state.state === 'none') return <p className="muted" data-testid="ground">Vicmap has no fine contours here, so the ground is drawn flat.</p>;
  if (state.state === 'failed')
    return (
      <div className="site" data-testid="ground">
        <p className="error" role="alert">
          The ground didn&apos;t load: {state.message}. It is drawn flat.
        </p>
        <button type="button" onClick={onRetry}>
          Retry
        </button>
      </div>
    );
  const { ground } = state;
  const lot = outerOf(parcel).map((outer) => footingOf(ground, outer));
  const footings = building ? footingsOf(ground, building) : [];
  const floors = footings.map((f) => f.floorM);
  const fallM = Math.max(...footings.map((f) => f.highM - f.lowM));
  return (
    <div className="site" data-testid="ground">
      <dl>
        <dt>Ground</dt>
        <dd data-testid="ground-lot">
          {m1(Math.min(...lot.map((f) => f.lowM)))} to {m1(Math.max(...lot.map((f) => f.highM)))} m above sea level
        </dd>
        {footings.length > 0 && (
          <>
            <dt>Ground floor</dt>
            <dd data-testid="ground-floor">
              {footings.length > 1
                ? `${m1(Math.min(...floors))} to ${m1(Math.max(...floors))} m, in ${footings.length} blocks. The ground falls up to ${m1(fallM)} m along the walls of one block.`
                : `${m1(floors[0])} m. The ground falls ${m1(fallM)} m along its walls.`}
            </dd>
          </>
        )}
      </dl>
      {building && <Steps building={building} ground={ground} dispatch={dispatch} />}
      <p className="muted">From Vicmap {ground.intervalM} m contours. Not a survey.</p>
    </div>
  );
}
