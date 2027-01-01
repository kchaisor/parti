import { useLayoutEffect, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { DesignAction } from './lib/sketch/design';
import { entranceAt, type Entrance } from './lib/sketch/entrances';
import type { SketchState } from './lib/sketch/state';
import { hiddenOnGround } from './map/blockOverlay';
import type { Apartments } from './useApartments';

const TAP_PX = 4;

interface Props {
  mapRef: RefObject<MapLibreMap | null>;
  state: SketchState;
  apartments: Apartments | null;
  dispatch: Dispatch<DesignAction>;
}
interface Drag {
  index: number;
  id: number;
  x: number;
  y: number;
  /** Where it would land. null until it has really moved. */
  to: Entrance | null;
}

/** An arrow on the ground at each entrance, pointing in. Drag one to another wall to move it. */
export function EntranceMarkers({ mapRef, state, apartments, dispatch }: Props) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const building = state.kind === 'closed' && !state.pull && !state.splitting && !state.opening && !state.arranging && !state.placing && !state.landscaping ? state : null;
  const plan = building && apartments?.shown && apartments.plan.kind === 'ok' ? apartments.plan : null;
  const entrances = plan && apartments ? apartments.entrances : [];
  const at = entrances.map((e, i) => (drag?.index === i && drag.to) || e);
  const top = apartments?.floor;

  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!map || !building) return;
    const place = () =>
      at.forEach((e, i) => {
        const el = refs.current[i];
        if (!el) return;
        const [out, door] = [map.project(e.outside), map.project(e.door)];
        el.style.transform = `translate(${out.x.toFixed(1)}px, ${out.y.toFixed(1)}px) translate(-50%, -50%)`;
        el.style.setProperty('--turn', `${((Math.atan2(door.y - out.y, door.x - out.x) * 180) / Math.PI).toFixed(1)}deg`);
        el.dataset.behind = String(hiddenOnGround(map, building, out, top));
      });
    place();
    map.on('move', place);
    map.on('resize', place);
    return () => {
      map.off('move', place);
      map.off('resize', place);
    };
  });

  if (!plan || !apartments) return null;
  const onMove = (e: ReactPointerEvent) => {
    const map = mapRef.current;
    if (!map || drag?.id !== e.pointerId) return;
    if (!drag.to && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < TAP_PX) return;
    const box = map.getContainer().getBoundingClientRect();
    const { lng, lat } = map.unproject([e.clientX - box.left, e.clientY - box.top]);
    const to = entranceAt(plan, [lng, lat], apartments.streetDeg);
    if (to) setDrag({ ...drag, to });
  };
  const drop = (e: ReactPointerEvent) => {
    if (drag?.id !== e.pointerId) return;
    const { to, index } = drag;
    setDrag(null);
    if (to) dispatch({ type: 'setEntrances', entrances: entrances.map((o, i) => (i === index ? to.door : o.door)) });
  };
  return (
    <>
      {at.map((e, i) => (
        <button
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          className="entrance"
          data-testid="entrance-marker"
          data-dragging={drag?.index === i}
          aria-label={`Entrance, ${e.name}. Drag to another wall.`}
          title="Entrance: drag to another wall"
          onPointerDown={(ev) => {
            if (drag || ev.button !== 0) return;
            ev.currentTarget.setPointerCapture(ev.pointerId);
            setDrag({ index: i, id: ev.pointerId, x: ev.clientX, y: ev.clientY, to: null });
          }}
          onPointerMove={onMove}
          onPointerUp={drop}
          onPointerCancel={() => setDrag(null)}
        >
          <svg viewBox="-14 -14 28 28" aria-hidden="true">
            <circle r="12" />
            <path d="M-6 0H5M0 -5L5 0L0 5" />
          </svg>
          {drag?.index === i && <span>{e.name}</span>}
        </button>
      ))}
    </>
  );
}
