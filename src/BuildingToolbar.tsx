import { useLayoutEffect, useRef, type Dispatch, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { DesignAction } from './lib/sketch/design';
import type { SketchState } from './lib/sketch/state';

const GAP_PX = 36;
const EDGE_PX = 12;

interface Props {
  mapRef: RefObject<MapLibreMap | null>;
  state: SketchState;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: Dispatch<DesignAction>;
}

/** Undo and redo stay put at the bottom of the map; storeys and redraw follow the building. */
export function BuildingToolbar({ mapRef, state, canUndo, canRedo, dispatch }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const building = state.kind === 'closed' && !state.pull ? state : null;
  const ring = building?.ring;

  useLayoutEffect(() => {
    const map = mapRef.current;
    const el = ref.current;
    if (!map || !el || !ring) return;
    const place = () => {
      const px = ring.map((p) => map.project(p));
      const { clientWidth, clientHeight } = map.getContainer();
      const right = Math.max(...px.map((p) => p.x)) + GAP_PX;
      const middle = (Math.min(...px.map((p) => p.y)) + Math.max(...px.map((p) => p.y))) / 2;
      const x = Math.max(EDGE_PX, Math.min(right, clientWidth - el.offsetWidth - EDGE_PX));
      const y = Math.max(EDGE_PX, Math.min(middle - el.offsetHeight / 2, clientHeight - el.offsetHeight - EDGE_PX));
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };
    place();
    map.on('move', place);
    map.on('resize', place);
    return () => {
      map.off('move', place);
      map.off('resize', place);
    };
  }, [mapRef, ring]);

  if (state.kind === 'none' || state.kind === 'needType') return null;
  const ink = state.kind === 'drawing' ? state.ink : undefined;
  const storeys = building?.suggestions.storeys ?? 0;
  return (
    <>
      <div className="tools history" role="toolbar" aria-label="History">
        <button type="button" data-testid="design-undo" disabled={!canUndo} onClick={() => dispatch({ type: 'undo' })}>
          Undo
        </button>
        <button type="button" data-testid="design-redo" disabled={!canRedo} onClick={() => dispatch({ type: 'redo' })}>
          Redo
        </button>
        {ink && (
          <button type="button" className="build" data-testid="toolbar-build" disabled={!ink.form || ink.reading} onClick={() => dispatch({ type: 'buildForm' })}>
            Build
          </button>
        )}
      </div>
      {building && (
        <div ref={ref} className="tools beside" role="toolbar" aria-label="Building" data-testid="building-toolbar">
          <button type="button" aria-label="Add a storey" data-testid="storey-up" onClick={() => dispatch({ type: 'setStoreys', value: storeys + 1 })}>
            +
          </button>
          <span className="storeys" aria-live="polite">
            <strong>{storeys}</strong> {storeys === 1 ? 'storey' : 'storeys'}
          </span>
          <button type="button" aria-label="Remove a storey" data-testid="storey-down" disabled={storeys <= 1} onClick={() => dispatch({ type: 'setStoreys', value: storeys - 1 })}>
            −
          </button>
          <button type="button" data-testid="toolbar-redraw" onClick={() => dispatch({ type: 'redraw' })}>
            Redraw
          </button>
        </div>
      )}
    </>
  );
}
