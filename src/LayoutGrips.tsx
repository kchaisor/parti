import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from './lib/geo';
import type { DesignAction } from './lib/sketch/design';
import type { Layout } from './lib/sketch/layout';
import { besideHome, movedCore, movedCorridor, wallMover } from './lib/sketch/places';
import type { SketchState } from './lib/sketch/state';
import { fromRoof, roofPoint } from './map/blockOverlay';
import type { Apartments } from './useApartments';

const TAP_PX = 4;

interface Props {
  mapRef: RefObject<MapLibreMap | null>;
  state: SketchState;
  apartments: Apartments | null;
  dispatch: Dispatch<DesignAction>;
}
interface Drag {
  id: number;
  grip: number;
  x: number;
  y: number;
  /** From the finger to the middle of the grip. */
  dx: number;
  dy: number;
  height: number;
  /** The layout for a spot on the plan. */
  move: (to: Position) => Layout;
  layout: Layout | null;
}

/** Handles on the stairs, lifts and corridors while the building is being arranged. The apartments follow as one is dragged. */
export function LayoutGrips({ mapRef, state, apartments, dispatch }: Props) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const dragRef = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const building = state.kind === 'closed' && state.arranging && !state.pull ? state : null;
  const plan = building && apartments?.shown && apartments.plan.kind === 'ok' ? apartments.plan : null;
  const shownTo = apartments?.floor ?? Infinity;
  const chosen = apartments?.pickedHome ?? null;
  // Floors above can cover part of a home, so its walls are found on its own floor.
  const homeTop = Math.min(shownTo, chosen?.floor.to ?? Infinity);
  const walls = chosen
    ? (['start', 'end'] as const).flatMap((way) => {
        const other = besideHome(chosen.floor, chosen.home, way);
        const { at } = chosen.floor.rows[chosen.home.row];
        const { a0, a1 } = chosen.home;
        const wall = way === 'start' ? a0 : a1;
        return other ? [{ kind: 'wall' as const, top: homeTop, at: at(wall), toward: [at(wall - 1), at(wall + 1)] as [Position, Position], label: 'Shared wall', other, hold: at(way === 'start' ? a1 - 0.3 : a0 + 0.3) }] : [];
      })
    : [];
  const grips = plan
    ? [
        ...plan.corridors.map((c) => ({ kind: 'corridor' as const, top: shownTo, at: c.at, toward: c.oneSide, label: 'Corridor' })),
        ...plan.cores.map((c) => ({ kind: 'core' as const, top: shownTo, at: c.at, toward: null, label: c.lift ? 'Lifts and fire stair' : 'Fire stair' })),
        ...walls,
      ]
    : [];

  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!map || !building) return;
    const place = () =>
      grips.forEach((g, i) => {
        const el = refs.current[i];
        const spot = el && roofPoint(map, building, g.at, g.top);
        if (!el || !spot) return;
        el.style.transform = `translate(${spot.px.x.toFixed(1)}px, ${spot.px.y.toFixed(1)}px) translate(-50%, -50%)`;
        el.dataset.behind = String(spot.behind);
        if (!g.toward) return;
        const [a, b] = g.toward.map((p) => roofPoint(map, building, p, g.top)?.px);
        if (a && b) el.style.setProperty('--turn', `${((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI).toFixed(1)}deg`);
      });
    place();
    map.on('move', place);
    map.on('resize', place);
    return () => {
      map.off('move', place);
      map.off('resize', place);
    };
  });

  const preview = apartments?.preview;
  const stop = () => {
    dragRef.current = null;
    setDragging(null);
    preview?.(null);
  };
  // Undo, or leaving the tool, ends a drag.
  const layout = building?.layout;
  useEffect(() => () => {
    dragRef.current = null;
    setDragging(null);
    preview?.(null);
  }, [building?.ring, building?.arranging, layout, preview]);

  if (!plan || !building || !apartments) return null;
  const pointIn = (e: ReactPointerEvent, map: MapLibreMap) => {
    const box = map.getContainer().getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const onDown = (e: ReactPointerEvent<HTMLButtonElement>, i: number) => {
    const map = mapRef.current;
    const spot = map && roofPoint(map, building, grips[i].at, grips[i].top);
    if (!map || !spot || dragRef.current || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pointIn(e, map);
    const n = plan.corridors.length;
    // Works from the layout as it was, so nothing drifts while dragging.
    const { layout: now } = building;
    const wall = walls[i - n - plan.cores.length];
    const moveWall = wall && chosen ? wallMover(plan, now, chosen.floor, chosen.home, wall.other) : null;
    // The picked home stays picked by its far end while its wall moves.
    if (wall) apartments.pick(wall.hold);
    const move = (to: Position) => ({ ...now, ...(moveWall ? moveWall(to) : i < n ? movedCorridor(plan, now, i, to) : movedCore(plan, now, i - n, to)) });
    dragRef.current = { id: e.pointerId, grip: i, ...p, dx: spot.px.x - p.x, dy: spot.px.y - p.y, height: spot.height, move, layout: null };
    setDragging(i);
  };
  const onMove = (e: ReactPointerEvent) => {
    const map = mapRef.current;
    const drag = dragRef.current;
    if (!map || drag?.id !== e.pointerId) return;
    const p = pointIn(e, map);
    if (!drag.layout && Math.hypot(p.x - drag.x, p.y - drag.y) < TAP_PX) return;
    const to = fromRoof(map, building, { x: p.x + drag.dx, y: p.y + drag.dy }, drag.height);
    if (!to) return;
    drag.layout = drag.move(to);
    apartments.preview(drag.layout);
  };
  const onUp = (e: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (drag?.id !== e.pointerId) return;
    stop();
    if (drag.layout) dispatch({ type: 'setPlaces', places: { cores: drag.layout.cores, corridors: drag.layout.corridors, kept: drag.layout.kept } });
    else turn(drag.grip);
  };
  /** A tap on a stair or lift core turns it. */
  const turn = (i: number) => {
    if (grips[i]?.kind !== 'core') return;
    const places = apartments.turnCore(i - plan.corridors.length);
    if (places) dispatch({ type: 'setPlaces', places });
  };
  return (
    <>
      {grips.map((g, i) => (
        <button
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          className="grip"
          data-testid={`grip-${g.kind}`}
          data-kind={g.kind}
          data-dragging={dragging === i}
          aria-label={`${g.label}. Drag to move${g.kind === 'core' ? ', press to rotate' : ''}.`}
          title={`${g.label}: drag to move${g.kind === 'core' ? ', tap to rotate' : ''}`}
          onClick={(e) => e.detail === 0 && turn(i)}
          onPointerDown={(e) => onDown(e, i)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={stop}
        >
          <svg viewBox="-14 -14 28 28" aria-hidden="true">
            <circle r="12" />
            <path d={g.kind === 'core' ? 'M-7 0H7M0 -7V7' : 'M-7 0H7M-4 -3L-7 0L-4 3M4 -3L7 0L4 3'} />
          </svg>
        </button>
      ))}
    </>
  );
}
