import { useLayoutEffect, useRef, type Dispatch, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { cornerCuts, isSplit, type Block } from './lib/sketch/blocks';
import type { DesignAction } from './lib/sketch/design';
import { blockName, storeyRange } from './lib/sketch/panelCopy';
import type { SketchState } from './lib/sketch/state';

const GAP_PX = 36;
const EDGE_PX = 12;

interface Props {
  mapRef: RefObject<MapLibreMap | null>;
  state: SketchState;
  blocks: Block[] | null;
  /** The apartments are drawn, so there is a layout to arrange. */
  canArrange: boolean;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: Dispatch<DesignAction>;
}

/** Undo and redo stay put at the bottom of the map; storeys and redraw follow the building. */
export function BuildingToolbar({ mapRef, state, blocks, canArrange, canUndo, canRedo, dispatch }: Props) {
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
  }, [mapRef, ring, building?.splitting, building?.arranging]);

  if (state.kind === 'none' || state.kind === 'needType') return null;
  const ink = state.kind === 'drawing' ? state.ink : undefined;
  const all = blocks ?? [];
  const chosen = all.findIndex((b) => b.path === building?.selectedBlock);
  const active = chosen >= 0 ? [all[chosen]] : all;
  const range = storeyRange(active.map((b) => b.storeys));
  const split = isSplit(building?.split);
  const corners = building?.splitting ? cornerCuts(building.ring, building.split ?? { storeys: building.suggestions.storeys }) : [];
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
          {building.splitting ? (
            <>
              <span className="tool-note">Draw a line across the building</span>
              {corners.length > 0 && (
                <button type="button" data-testid="split-corners" onClick={() => dispatch({ type: 'addCuts', cuts: corners })}>
                  At corners
                </button>
              )}
              <button type="button" data-testid="split-done" onClick={() => dispatch({ type: 'endSplit' })}>
                Done
              </button>
            </>
          ) : building.arranging && canArrange ? (
            <>
              <span className="tool-note">Drag a stair, lift or corridor</span>
              <button type="button" data-testid="arrange-done" onClick={() => dispatch({ type: 'endArrange' })}>
                Done
              </button>
            </>
          ) : (
            <>
              <button type="button" aria-label="Add a storey" data-testid="storey-up" onClick={() => dispatch({ type: 'stepStoreys', by: 1 })}>
                +
              </button>
              <span className="storeys" aria-live="polite">
                {split && <span className="which">{chosen >= 0 ? blockName(chosen) : 'All blocks'}</span>}
                <strong>{range}</strong> {range === '1' ? 'storey' : 'storeys'}
              </span>
              <button type="button" aria-label="Remove a storey" data-testid="storey-down" disabled={active.every((b) => b.storeys <= 1)} onClick={() => dispatch({ type: 'stepStoreys', by: -1 })}>
                −
              </button>
              <button type="button" className="ruled" data-testid="split" onClick={() => dispatch({ type: 'startSplit' })}>
                Split
              </button>
              {canArrange && (
                <button type="button" data-testid="arrange" onClick={() => dispatch({ type: 'startArrange' })}>
                  Arrange
                </button>
              )}
              {split && (
                <button type="button" data-testid="join" onClick={() => dispatch({ type: 'joinBlocks' })}>
                  Join all
                </button>
              )}
              <button type="button" data-testid="toolbar-redraw" onClick={() => dispatch({ type: 'redraw' })}>
                Redraw
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
