import type { PolygonGeometry, Position } from './lib/geo';
import { footingOf } from './lib/ground';
import type { GroundState } from './useGround';

interface Props {
  state: GroundState;
  parcel: PolygonGeometry;
  /** The outline of the building being worked on, once drawn. */
  ring: Position[] | null;
  onRetry: () => void;
}

const m1 = (v: number) => v.toFixed(1);
const outerOf = (g: PolygonGeometry) => (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => (p as number[][][])[0])) as Position[][];

/** What the ground on the map is made from, and how the building sits on it. */
export function GroundView({ state, parcel, ring, onRetry }: Props) {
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
  const footing = ring && footingOf(ground, ring);
  return (
    <div className="site" data-testid="ground">
      <dl>
        <dt>Ground</dt>
        <dd data-testid="ground-lot">
          {m1(Math.min(...lot.map((f) => f.lowM)))} to {m1(Math.max(...lot.map((f) => f.highM)))} m above sea level
        </dd>
        {footing && (
          <>
            <dt>Ground floor</dt>
            <dd data-testid="ground-floor">
              {m1(footing.floorM)} m. The ground falls {m1(footing.highM - footing.lowM)} m along its walls.
            </dd>
          </>
        )}
      </dl>
      <p className="muted">From Vicmap {ground.intervalM} m contours. Not a survey.</p>
    </div>
  );
}
