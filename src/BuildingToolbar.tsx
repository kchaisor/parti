import { useLayoutEffect, useRef, useState, type Dispatch, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { autoSplitOf } from './lib/sketch/autoSplit';
import { cornerCuts, isSplit, type Block } from './lib/sketch/blocks';
import type { DesignAction } from './lib/sketch/design';
import { USUAL_OPENING_M, openingName } from './lib/sketch/openings';
import { blockName, storeyRange } from './lib/sketch/panelCopy';
import { besideHome, locked, merged, unlocked } from './lib/sketch/places';
import type { Apartments } from './useApartments';
import { NO_ROOM_TO_TURN } from './LayoutControls';
import { homeSize } from './lib/sketch/apartmentRules';
import { othersOf, type SketchState } from './lib/sketch/state';
import type { PolygonGeometry } from './lib/geo';
import type { Ground } from './lib/ground';

const GAP_PX = 36;
const EDGE_PX = 12;

interface Props {
  mapRef: RefObject<MapLibreMap | null>;
  state: SketchState;
  blocks: Block[] | null;
  parcel: PolygonGeometry | null;
  ground: Ground | null;
  /** The apartments are drawn, so there is a layout to arrange. */
  canArrange: boolean;
  apartments: Apartments | null;
  /** The building shows all in white. */
  white: boolean;
  onWhite: (on: boolean) => void;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: Dispatch<DesignAction>;
}

/** What can be done to the picked apartment. */
function HomeTools({ apartments: { plan, layout, pickedHome }, dispatch }: { apartments: Apartments; dispatch: Dispatch<DesignAction> }) {
  if (!pickedHome || plan.kind !== 'ok') return null;
  const { home, number, floor } = pickedHome;
  const beside = (['start', 'end'] as const).flatMap((way) => besideHome(floor, home, way) ?? []);
  return (
    <>
      <span className="storeys" aria-live="polite" data-testid="picked-home">
        <span className="which">Apartment {number}</span>
        {homeSize(home.kind).short}, {Math.round(home.areaM2)} m²
      </span>
      <button type="button" data-testid="home-lock" aria-pressed={home.kept} onClick={() => dispatch({ type: 'setPlaces', places: (home.kept ? unlocked : locked)(plan, layout, floor, home) })}>
        {home.kept ? 'Unlock' : 'Lock'}
      </button>
      {beside.map((other) => {
        const places = merged(plan, layout, floor, home, other);
        return (
          places && (
            <button key={other.a0} type="button" data-testid="home-merge" onClick={() => dispatch({ type: 'setPlaces', places })}>
              Merge with {floor.homes.indexOf(other) + 1}
            </button>
          )
        );
      })}
    </>
  );
}

/** Undo and redo stay put at the bottom of the map; storeys and redraw follow the building. */
export function BuildingToolbar({ mapRef, state, blocks, parcel, ground, canArrange, apartments, white, onWhite, canUndo, canRedo, dispatch }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const building = state.kind === 'closed' && !state.pull && !state.drag ? state : null;
  const ring = building?.ring;
  /** The outline Parti last tried to split and found best whole. */
  const [bestWhole, setBestWhole] = useState<typeof ring>(undefined);
  const autoCut = () => {
    if (!building) return;
    const cuts = autoSplitOf(building, building.stepped ? ground : null);
    setBestWhole(cuts ? undefined : building.ring);
    if (cuts) dispatch({ type: 'autoSplit', split: cuts });
  };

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
  }, [mapRef, ring, building?.splitting, building?.opening, building?.selectedOpening, building?.placing, building?.arranging, apartments?.pickedHome]);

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
      <div className="tools history" role="toolbar" aria-label="History and view">
        <button type="button" data-testid="design-undo" disabled={!canUndo} onClick={() => dispatch({ type: 'undo' })}>
          Undo
        </button>
        <button type="button" data-testid="design-redo" disabled={!canRedo} onClick={() => dispatch({ type: 'redo' })}>
          Redo
        </button>
        {state.kind === 'closed' && !state.arranging && (
          <button type="button" data-testid="white-view" aria-pressed={white} onClick={() => onWhite(!white)}>
            White
          </button>
        )}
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
              <span className="tool-note" role="status">{bestWhole === ring ? 'Parti finds no better split. You can still draw one.' : 'Draw a line across the building'}</span>
              {(canArrange || building.layout?.access) && (
                <button type="button" data-testid="split-auto" onClick={autoCut}>
                  Auto
                </button>
              )}
              {corners.length > 0 && (
                <button type="button" data-testid="split-corners" onClick={() => dispatch({ type: 'addCuts', cuts: corners })}>
                  At corners
                </button>
              )}
              <button type="button" data-testid="split-done" onClick={() => dispatch({ type: 'endSplit' })}>
                Done
              </button>
            </>
          ) : building.opening ? (
            <>
              <span className="tool-note">Drag a box on the roof, or tap for {USUAL_OPENING_M} × {USUAL_OPENING_M} m. Against a wall it makes a notch.</span>
              {building.selectedOpening !== undefined && building.openings?.[building.selectedOpening] && (
                <button type="button" data-testid="toolbar-opening-remove" onClick={() => dispatch({ type: 'removeOpening', index: building.selectedOpening! })}>
                  Remove {openingName(building.openings[building.selectedOpening], building.selectedOpening).toLowerCase()}
                </button>
              )}
              <button type="button" data-testid="opening-done" onClick={() => dispatch({ type: 'endOpening' })}>
                Done
              </button>
            </>
          ) : building.placing ? (
            <>
              <span className="tool-note">Drag {othersOf(state).length ? 'a' : 'the'} building to move it, or the round handle to turn it</span>
              {([15, -15] as const).map((byDeg) => (
                <button key={byDeg} type="button" data-testid={byDeg > 0 ? 'turn-left' : 'turn-right'} aria-label={byDeg > 0 ? 'Turn 15 degrees left' : 'Turn 15 degrees right'} onClick={() => dispatch({ type: 'turnBuilding', byDeg, parcel })}>
                  {byDeg > 0 ? '↺' : '↻'} 15°
                </button>
              ))}
              <button type="button" className="ruled" data-testid="place-done" onClick={() => dispatch({ type: 'endPlacing' })}>
                Done
              </button>
            </>
          ) : building.arranging && canArrange ? (
            <>
              {apartments?.pickedHome ? <HomeTools apartments={apartments} dispatch={dispatch} /> : <span className="tool-note" role="status">{apartments?.stuckCore != null ? NO_ROOM_TO_TURN : 'Drag a stair, lift or corridor. Tap a stair or lift to rotate it, or an apartment to change it.'}</span>}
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
              <button type="button" className="ruled" data-testid="move" onClick={() => dispatch({ type: 'startPlacing' })}>
                Move
              </button>
              <button type="button" data-testid="split" onClick={() => dispatch({ type: 'startSplit' })}>
                Split
              </button>
              <button type="button" data-testid="open-up" onClick={() => dispatch({ type: 'startOpening' })}>
                Courtyard
              </button>
              {canArrange && !building.layout?.access && (
                <button type="button" data-testid="arrange" onClick={() => dispatch({ type: 'startArrange' })}>
                  Arrange
                </button>
              )}
              {canArrange && apartments && (
                <button type="button" data-testid="roof" onClick={() => apartments.setFloor(apartments.roof ? apartments.tallest : Infinity)}>
                  {apartments.roof ? 'Roof off' : 'Roof on'}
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
