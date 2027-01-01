import { useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { PolygonGeometry } from './lib/geo';
import { footprintOf, type Footprint } from './lib/sketch/clip';
import { backspaceUndoes, historyKey, isPrimaryButton } from './lib/sketch/keys';
import { AXIS_FRAME, measureSketch, type Measure } from './lib/sketch/measure';
import { streetEdgeBearing, streetFacingDeg, type ParcelEdge, type StreetEdge } from './lib/sketch/streetEdge';
import { canRedo, canUndo, designReducer, initialDesign, type DesignAction } from './lib/sketch/design';
import { lineOutline, placesPoints, ringsOf, slotOf, type Form, type SketchState } from './lib/sketch/state';
import { footingOf, type Footing, type Ground } from './lib/ground';
import { blockFooting, dropUnder } from './lib/sketch/levels';
import type { SetbackLot } from './lib/sketch/pullLimits';
import { RIGID_FREEHAND, rigidOutline } from './lib/sketch/rigid';
import { outlineFromStroke } from './lib/sketch/strokeOutline';
import { heightsOf } from './lib/sketch/floors';
import { formSuggestions, type HeldView } from './lib/sketch/formInk';
import { legSnap, orthoSnap, type OrthoSnap } from './lib/sketch/orthoSnap';
import type { Position } from './lib/geo';
import type { Tier } from './lib/sketch/stepBacks';
import { PEN_DRAG_START_PX, SNAP_ORTHO_TOLERANCE_DEG, TOUCH_HIT_RADIUS_PX } from './lib/sketch/tolerances';
import { addDrawingLayers } from './map/drawingLayers';
import { readFormWhenIdle } from './map/formReading';
import { holdView, removeInk, syncInk } from './map/inkOverlay';
import { cutLines, openingSpot, pickOpening, removeOpenings, roofSpot, syncOpenings } from './map/openingOverlay';
import { drawnOpening, movedOpening, usualOpening, type Opening } from './lib/sketch/openings';
import { cutsBetween, fromRoof, pickBlock, pickBuilding, planPoint, removeBlockOverlay, showCutPreview, syncBlockCuts } from './map/blockOverlay';
import { removeApartments, syncApartments, type PlannedBuilding } from './map/apartmentOverlay';
import { attachMassView, setMassData, type MassBuilding } from './map/mass';
import { standingBlocks } from './map/standingBlocks';
import { finishRise, startRise } from './map/massRise';
import { onTurnHandle, removePlacing, syncPlacing } from './map/placeOverlay';
import { groundsStroke } from './map/groundsTool';
import { attachPullEdge, type PullEdgeHandle, type PullMap } from './map/pullEdge';
import { nearFirstVertex, setSketchData } from './map/sketch';
import { removeEdgeOverlay } from './map/edgeOverlay';
import { useApartments } from './useApartments';
import { builtBlocks, builtFootprint, builtTiers, hideCores, useOthers, type BuiltBlock, type BuiltTier } from './useOthers';
import { useAutoSplit } from './useAutoSplit';
import { usePenOnly } from './usePenOnly';
import { removeSnapPill } from './map/snapPill';
import { attachTouchInput, type DirectGesture, type DirectKind, type TouchInputHandle } from './map/touchInput';

const MIN_STROKE_STEP_PX = 2;
/** Shorter than this, a line drawn with the split tool is a tap. */
const MIN_CUT_PX = 12;

export const isSketching = (s: SketchState) => s.kind === 'idle' || s.kind === 'drawing';
export const locksParcelSelection = (s: SketchState) => s.kind === 'idle' || s.kind === 'drawing' || s.kind === 'closed';

type Px = { x: number; y: number };

/** Freehand strokes and pulls own the mouse drag, so the map's own drag pan is off for them. */
const drawsForm = (s: SketchState) => (s.kind === 'idle' || s.kind === 'drawing') && s.mode === 'form';
const ownsMouseDrag = (s: SketchState) => drawsForm(s) || (isSketching(s) && 'mode' in s && s.mode === 'freehand') || (s.kind === 'closed' && (!!s.pull || !!s.splitting || !!s.opening || !!s.landscaping || !!s.drag));

const NO_HEADS: Tier[] = [];

export function useSketch(
  mapRef: RefObject<MapLibreMap | null>,
  mapReady: boolean,
  lockRef: RefObject<boolean>,
  pfi: string | null,
  geometry: PolygonGeometry | null,
  edges: ParcelEdge[],
  zones: string[] | null,
  ground: Ground | null,
  /** The ground is still loading, so it is too soon to say how a building should meet it. */
  groundLoading: boolean,
) {
  const [design, dispatch] = useReducer(designReducer, initialDesign);
  const state = design.sketch;
  const [live, setCursor] = useState<OrthoSnap | null>(null);
  const cursor = live?.point ?? null;
  const stateRef = useRef(state);
  stateRef.current = state;
  const designRef = useRef(design);
  designRef.current = design;
  const liveRef = useRef<OrthoSnap | null>(null);
  const pullRef = useRef<PullEdgeHandle | null>(null);
  const touchRef = useRef<TouchInputHandle | null>(null);
  const { penOnly, penOnlyRef, setPenOnly } = usePenOnly();
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  const setbacksRef = useRef<SetbackLot>({ zones, edges });
  setbacksRef.current = { zones, edges, dropUnder: dropUnder(ground) };
  lockRef.current = locksParcelSelection(state);

  const blocks: BuiltBlock[] | null = useMemo(() => {
    return state.kind === 'closed' ? builtBlocks(state, geometry) : null;
  }, [state, geometry]);
  const plainTiers: BuiltTier[] | null = useMemo(() => {
    return state.kind === 'closed' ? builtTiers(state, geometry) : null;
  }, [state, geometry]);

  const streetDeg = useMemo(() => streetFacingDeg(edges), [edges]);
  const apartments = useApartments(state, plainTiers, streetDeg);
  const allHeads = apartments?.heads ?? NO_HEADS;
  const tiers = useMemo(() => (plainTiers && state.kind === 'closed' ? hideCores(plainTiers, allHeads, state) : plainTiers), [plainTiers, allHeads, state]);
  /** The homes to draw in the building. The split tool needs the plain blocks. */
  const homes = apartments?.shown && apartments.plan.kind === 'ok' && state.kind === 'closed' && !state.splitting ? apartments.plan.floors : null;
  /** Out of the way while a cut is drawn across the roof. */
  const heads = state.kind === 'closed' && !state.splitting ? allHeads : NO_HEADS;
  const pickedRing = apartments?.pickedHome?.home.ring ?? null;
  const pickRef = useRef(apartments?.pick);
  pickRef.current = apartments?.pick;
  const others = useOthers(state, geometry, streetDeg);
  // The other buildings follow the last choice, because there is no plan here while a wall is pulled or a new outline is drawn.
  const homesView = useRef({ shown: true, top: Infinity, roof: true });
  if (apartments) homesView.current = { shown: apartments.shown, top: apartments.shown && apartments.floor < apartments.tallest ? apartments.floor : Infinity, roof: !apartments.shown || apartments.roof };
  // This building has no floors to lift off, so there would be no way to put them back on the others.
  else if (state.kind === 'closed' && !state.pull && !state.drag) homesView.current = { ...homesView.current, top: Infinity, roof: true };
  const { shown: homesShown, top, roof } = homesView.current;
  const planned: PlannedBuilding[] = useMemo(() => {
    const rest = others.map((o) => ({ form: o.building, floors: homesShown ? o.floors : null }));
    return state.kind === 'closed' ? [{ form: state, floors: homes, selectedBlock: state.selectedBlock, picked: pickedRing }, ...rest] : rest;
  }, [state, homes, others, homesShown, pickedRing]);
  const plannedRef = useRef(planned);
  plannedRef.current = planned;
  const topRef = useRef(top);
  topRef.current = top;
  const roofRef = useRef(roof);
  roofRef.current = roof;
  const homesRef = useRef(homes);
  homesRef.current = homes;

  useEffect(() => {
    dispatch(pfi ? { type: 'parcelSelected' } : { type: 'parcelCleared' });
    setCursor(null);
  }, [pfi]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    addDrawingLayers(map);

    // Keeps stateRef ahead of the render, so two events in one frame never act on an old state.
    const act = (action: DesignAction) => {
      designRef.current = designReducer(designRef.current, action);
      stateRef.current = designRef.current.sketch;
      dispatch(action);
    };

    const geoAt = (p: Px): Position => {
      const ll = map.unproject([p.x, p.y]);
      return [ll.lng, ll.lat];
    };
    const endStroke = (stroke: Px[]) => {
      const outline = outlineFromStroke(stroke);
      const ring = outline?.points.map(geoAt);
      act({ type: 'strokeEnd', outline: outline && ring && { ring, curved: outline.curved, rigid: rigidOutline(ring, RIGID_FREEHAND, (p) => map.project([p[0], p[1]])) }, parcel: geometryRef.current });
    };

    /** 3D sketch: the stroke is drawn on screen as it happens and joins the others on lift. */
    const formStroke = (at: Px): DirectGesture => {
      map.stop();
      const { clientWidth, clientHeight } = map.getContainer();
      const fromCentre = (p: Px): Px => ({ x: p.x - clientWidth / 2, y: p.y - clientHeight / 2 });
      const { lng, lat } = map.getCenter();
      const view: HeldView = { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
      const stroke = [fromCentre(at)];
      const drawn = () => {
        const s = stateRef.current;
        return (s.kind === 'drawing' && s.ink?.strokes) || [];
      };
      return {
        move: (points) => {
          for (const p of points.map(fromCentre)) {
            const prev = stroke[stroke.length - 1];
            if (Math.hypot(p.x - prev.x, p.y - prev.y) >= MIN_STROKE_STEP_PX) stroke.push(p);
          }
          syncInk(map, [...drawn(), stroke]);
        },
        // A tap leaves no line.
        end: () => {
          if (stroke.length > 2) act({ type: 'addStroke', stroke, view });
          else syncInk(map, drawn());
        },
        cancel: () => syncInk(map, drawn()),
      };
    };

    const cutStroke = (at: Px): DirectGesture => {
      map.stop();
      let to = at;
      const closed = () => (stateRef.current.kind === 'closed' ? stateRef.current : null);
      const show = (line: [Px, Px] | null) => {
        const s = closed();
        if (s) showCutPreview(map, s, line);
      };
      return {
        move: (points) => {
          to = points[points.length - 1] ?? to;
          show([at, to]);
        },
        end: () => {
          show(null);
          const s = closed();
          if (!s) return;
          if (Math.hypot(to.x - at.x, to.y - at.y) < MIN_CUT_PX) {
            const path = s.split ? pickBlock(map, s, at, topRef.current) : null;
            if (path !== null) act({ type: 'selectBlock', path });
          } else act({ type: 'addCuts', cuts: cutsBetween(map, s, at, to) });
        },
        cancel: () => show(null),
      };
    };
    const placing = () => stateRef.current.kind === 'closed' && !!stateRef.current.placing;
    const arranging = () => stateRef.current.kind === 'closed' && !!stateRef.current.arranging;
    /** Picks what is at this pixel: another building, an apartment while this one is being arranged, or else a block. False when there is nothing to pick. */
    const pickAt = (at: Px, tapped = true): boolean => {
      const s = stateRef.current;
      if (s.kind !== 'closed') return false;
      const index = pickBuilding(map, s, at, topRef.current);
      if (index !== null && index !== slotOf(s)) {
        if (tapped) act({ type: 'selectBuilding', index });
      } else if (s.arranging) {
        if (tapped) pickRef.current?.(planPoint(map, s, at, topRef.current));
      } else if (s.split && !s.placing) {
        if (tapped) act({ type: 'selectBlock', path: index === null ? null : pickBlock(map, s, at, topRef.current) });
      } else return false;
      return index !== null;
    };
    /** Drags the building pressed on, or turns the one being placed by its handle. */
    const placeStroke = (at: Px): DirectGesture | null => {
      const s = stateRef.current;
      if (s.kind !== 'closed') return null;
      const turning = onTurnHandle(map, s, at);
      const index = turning ? null : pickBuilding(map, s, at, topRef.current);
      if (!turning && index === null) return null;
      map.stop();
      map.dragPan.disable();
      if (index !== null) act({ type: 'selectBuilding', index });
      act({ type: 'dragStart', kind: turning ? 'turn' : 'move', point: geoAt(at) });
      return {
        move: (points) => {
          const to = points[points.length - 1];
          if (to) act({ type: 'dragMove', point: geoAt(to), parcel: geometryRef.current });
        },
        end: () => act({ type: 'dragEnd' }),
        cancel: () => act({ type: 'dragCancel' }),
      };
    };
    /** A Pencil tap on a building picks from it. Fingers and the mouse do this through the map's click. */
    const buildingTap = (at: Px): DirectGesture | null => {
      if (!pickAt(at, false)) return null;
      let tap = true;
      return {
        move: (points) => {
          if (points.some((p) => Math.hypot(p.x - at.x, p.y - at.y) >= MIN_CUT_PX)) tap = false;
        },
        end: () => {
          if (tap) pickAt(at);
        },
        cancel: () => {},
      };
    };
    const opening = () => stateRef.current.kind === 'closed' && !!stateRef.current.opening;
    /** Draws a courtyard or notch on the roof, or drags one that is there. A tap picks one, or cuts one of the usual size. */
    const openingStroke = (at: Px): DirectGesture | null => {
      const s = stateRef.current;
      if (s.kind !== 'closed') return null;
      map.stop();
      const lines = cutLines(s.split);
      const picked = pickOpening(map, s, at);
      const from = picked === null ? roofSpot(map, s, at) : openingSpot(map, s, s.openings![picked], at);
      if (!from) return null;
      let made: Opening | null = null;
      let moved = false;
      const show = (o: Opening | null) => syncOpenings(map, stateRef.current, o, o ? picked : null);
      return {
        move: (points) => {
          const p = points[points.length - 1];
          if (!p || (!moved && Math.hypot(p.x - at.x, p.y - at.y) < MIN_CUT_PX)) return;
          moved = true;
          const to = fromRoof(map, s, p, from.heightM);
          made = to && (picked === null ? drawnOpening(s.ring, from.at, to, lines) : movedOpening(s.ring, s.openings![picked], from.at, to, lines));
          show(made);
        },
        end: () => {
          show(null);
          if (picked !== null) {
            if (made) act({ type: 'changeOpening', index: picked, opening: made });
            act({ type: 'selectOpening', index: picked });
            return;
          }
          const drawn = moved ? made : usualOpening(s.ring, from.at, lines);
          if (drawn) act({ type: 'addOpening', opening: drawn });
        },
        cancel: () => show(null),
      };
    };
    const landscaping = () => stateRef.current.kind === 'closed' && !!stateRef.current.landscaping;
    const groundGesture = (at: Px): DirectGesture | null => {
      const s = stateRef.current;
      const parcel = geometryRef.current;
      return s.kind === 'closed' && parcel ? groundsStroke({ map, state: s, parcel, top: topRef.current, act }, at) : null;
    };
    const splitting = () => stateRef.current.kind === 'closed' && !!stateRef.current.splitting;

    let mouseGesture: DirectGesture | null = null;
    /** True from a press that was a pull or a cut until the click the browser sends after it. */
    let pressUsed = false;
    let lastScreen: Px | null = null;
    let mouseStroke: Px[] = [];
    type PointerEvent = { lngLat: { lng: number; lat: number }; point: { x: number; y: number }; originalEvent?: { altKey?: boolean; button?: number } };
    const snapFor = (s: Extract<SketchState, { kind: 'drawing' }>, e: PointerEvent, closing: boolean): OrthoSnap =>
      s.mode === 'line'
        ? legSnap(s.points, [e.lngLat.lng, e.lngLat.lat], geometryRef.current, closing || !!e.originalEvent?.altKey)
        : orthoSnap(s.points[s.points.length - 1], [e.lngLat.lng, e.lngLat.lat], geometryRef.current, SNAP_ORTHO_TOLERANCE_DEG, closing || !!e.originalEvent?.altKey);
    /** Where the last point of a line was tapped. Snapping can put the point itself some way off. */
    let tapped: { at: Position; point: Position } | null = null;
    const placePoint = (at: Position, point: Position) => {
      act({ type: 'addVertex', point });
      tapped = { at, point };
    };
    /** An outline is finished on its first corner, a line on its last point again. */
    const finishesAt = (s: SketchState, p: Px, radiusPx?: number) =>
      s.kind === 'drawing' && (s.mode === 'line'
        ? s.points.length >= 2 && [s.points[s.points.length - 1], ...(tapped?.point === s.points[s.points.length - 1] ? [tapped.at] : [])].some((spot) => nearFirstVertex(map, spot, p, radiusPx))
        : s.points.length >= 3 && nearFirstVertex(map, s.points[0], p, radiusPx));
    const onClick = (e: PointerEvent) => {
      if (!isPrimaryButton(e.originalEvent)) return;
      const pointer = touch.lastPointer();
      const built = stateRef.current;
      if (built.kind === 'closed') {
        if (!built.splitting && !built.opening && !built.landscaping && !built.placing && !pressUsed && (built.arranging || !pull.hits(e.point, pointer !== 'mouse'))) pickAt(e.point);
        return;
      }
      // Pencil corners are placed by penLine below. A finger tap arrives here as a click.
      if (pointer === 'pen' || (pointer === 'touch' && penOnlyRef.current)) return;
      const s = stateRef.current;
      if ((s.kind !== 'idle' && s.kind !== 'drawing') || !placesPoints(s.mode)) return;
      const closing = finishesAt(s, e.point, pointer === 'touch' ? TOUCH_HIT_RADIUS_PX : undefined);
      if (s.kind === 'drawing' && closing) {
        act({ type: 'finish' });
        return;
      }
      const at: Position = [e.lngLat.lng, e.lngLat.lat];
      placePoint(at, s.kind === 'drawing' ? snapFor(s, e, false).point : at);
    };
    const onMouseDown = (e: PointerEvent) => {
      if (!isPrimaryButton(e.originalEvent) || touch.lastPointer() !== 'mouse') return;
      const s = stateRef.current;
      pressUsed = splitting() || opening() || landscaping() || (s.kind === 'closed' && pull.hits(e.point, false));
      if (splitting()) {
        mouseGesture = cutStroke(e.point);
        return;
      }
      if (opening()) {
        mouseGesture = openingStroke(e.point);
        return;
      }
      if (landscaping()) {
        mouseGesture = groundGesture(e.point);
        return;
      }
      if (placing()) {
        mouseGesture = placeStroke(e.point);
        return;
      }
      if (drawsForm(s)) {
        mouseGesture = formStroke(e.point);
        return;
      }
      if (s.kind !== 'idle' || s.mode !== 'freehand') return;
      lastScreen = e.point;
      mouseStroke = [e.point];
      act({ type: 'strokeStart', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseMove = (e: PointerEvent) => {
      if (mouseGesture) {
        mouseGesture.move([e.point]);
        return;
      }
      if (touch.lastPointer() === 'touch') return;
      const s = stateRef.current;
      if (s.kind === 'closed' && s.placing) map.getCanvas().style.cursor = onTurnHandle(map, s, e.point) || pickBuilding(map, s, e.point, topRef.current) !== null ? 'grab' : '';
      if (s.kind !== 'drawing') return;
      if (placesPoints(s.mode)) {
        // About to finish a line, so what shows is what will be built.
        setCursor(s.mode === 'line' && finishesAt(s, e.point) ? null : snapFor(s, e, finishesAt(s, e.point)));
        return;
      }
      if (lastScreen && Math.hypot(e.point.x - lastScreen.x, e.point.y - lastScreen.y) < MIN_STROKE_STEP_PX) return;
      lastScreen = e.point;
      mouseStroke.push(e.point);
      act({ type: 'strokeMove', point: [e.lngLat.lng, e.lngLat.lat] });
    };
    const onMouseUp = (e: MouseEvent) => {
      if (mouseGesture && isPrimaryButton(e)) {
        mouseGesture.end({ x: 0, y: 0 });
        mouseGesture = null;
        return;
      }
      const s = stateRef.current;
      if (isPrimaryButton(e) && s.kind === 'drawing' && s.mode === 'freehand') endStroke(mouseStroke);
    };
    const onKey = (e: KeyboardEvent) => {
      const history = historyKey(e, e.target as HTMLElement | null);
      if (history) {
        e.preventDefault();
        // While drawing corners, undo takes back the last one.
        const drawing = stateRef.current.kind === 'drawing' && !drawsForm(stateRef.current);
        act({ type: history === 'undo' && drawing ? 'undoVertex' : history });
        return;
      }
      if (e.key === 'Escape') {
        if (mouseGesture && (placing() || opening() || landscaping())) {
          mouseGesture.cancel();
          mouseGesture = null;
        } else if (landscaping()) act({ type: 'setLandscaping', tool: null });
        else act({ type: splitting() ? 'endSplit' : opening() ? 'endOpening' : placing() ? 'endPlacing' : arranging() ? 'endArrange' : 'cancel' });
      }
      if (e.key === 'Enter' && stateRef.current.kind === 'drawing' && placesPoints(stateRef.current.mode) && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') act({ type: 'finish' });
      if (e.key === 'Backspace' && backspaceUndoes(stateRef.current, e.target as HTMLElement | null)) {
        e.preventDefault();
        act({ type: 'undoVertex' });
      }
    };

    const freehandStroke = (at: Px): DirectGesture => {
      let prev = at;
      const stroke = [at];
      act({ type: 'strokeStart', point: geoAt(at) });
      return {
        move: (points) => {
          for (const p of points) {
            if (Math.hypot(p.x - prev.x, p.y - prev.y) < MIN_STROKE_STEP_PX) continue;
            prev = p;
            stroke.push(p);
            act({ type: 'strokeMove', point: geoAt(p) });
          }
        },
        end: () => endStroke(stroke),
        cancel: () => act({ type: 'cancel' }),
      };
    };
    /** Pencil polyline: a tap places a corner; a drag draws the edge live and places it on lift. */
    const penLine = (at: Px): DirectGesture => {
      const s = stateRef.current;
      const points = s.kind === 'drawing' ? s.points : [];
      const from = points.length ? points[points.length - 1] : geoAt(at);
      let started = points.length > 0;
      const closes = (p: Px) => finishesAt(s, p, TOUCH_HIT_RADIUS_PX);
      const line = s.kind === 'drawing' && s.mode === 'line';
      const snapped = (p: Px) => line ? legSnap(points, geoAt(p), geometryRef.current, closes(p)) : orthoSnap(from, geoAt(p), geometryRef.current, SNAP_ORTHO_TOLERANCE_DEG, closes(p));
      if (started && !(line && closes(at))) setCursor(snapped(at));
      return {
        move: (moved) => {
          const p = moved[moved.length - 1];
          if (!p) return;
          if (!started) {
            if (Math.hypot(p.x - at.x, p.y - at.y) < PEN_DRAG_START_PX) return;
            started = true;
            act({ type: 'addVertex', point: from });
          }
          setCursor(line && closes(p) ? null : snapped(p));
        },
        end: (p) => {
          setCursor(null);
          if (!started) act({ type: 'addVertex', point: from });
          else if (closes(p)) act({ type: 'finish' });
          else placePoint(geoAt(p), snapped(p).point);
        },
        cancel: () => {
          setCursor(null);
          if (started && points.length === 0) act({ type: 'undoVertex' });
        },
      };
    };
    const begin = (at: Px, kind: DirectKind): DirectGesture | null => {
      if (kind === 'touch' && penOnlyRef.current) return null;
      const s = stateRef.current;
      pressUsed = false;
      if (splitting()) return cutStroke(at);
      if (opening()) return openingStroke(at);
      if (landscaping()) return groundGesture(at);
      if (placing()) return placeStroke(at);
      if (!isSketching(s)) return pull.begin(at) ?? (kind === 'pen' ? buildingTap(at) : null);
      if (drawsForm(s)) return formStroke(at);
      if (s.mode === 'freehand') return s.kind === 'idle' ? freehandStroke(at) : null;
      return kind === 'pen' ? penLine(at) : null;
    };
    const touch = attachTouchInput({
      container: map.getCanvasContainer(),
      begin,
      stopMap: () => map.stop(),
      onNavigate: () => map.dragPan.enable(),
      onMouse: () => {
        if (ownsMouseDrag(stateRef.current)) map.dragPan.disable();
      },
      onPen: () => {
        if (penOnlyRef.current === null) setPenOnly(true);
      },
    });
    touchRef.current = touch;

    const pull = attachPullEdge({ map: map as unknown as PullMap, getState: () => stateRef.current, getParcel: () => geometryRef.current, getSetbacks: () => setbacksRef.current, dispatch: act, ignoreMouse: () => touch.lastPointer() === 'touch' });
    pullRef.current = pull;
    const detachMassView = attachMassView(map);

    map.on('click', onClick);
    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKey);
    return () => {
      touch.detach();
      touchRef.current = null;
      pull.detach();
      detachMassView();
      pullRef.current = null;
      map.off('click', onClick);
      map.off('mousedown', onMouseDown);
      map.off('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKey);
    };
  }, [mapRef, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const sketching = isSketching(state);
    if (ownsMouseDrag(state) && !touchRef.current?.navigating()) map.dragPan.disable();
    else map.dragPan.enable();
    if (sketching) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
    map.getCanvas().style.cursor = sketching || (state.kind === 'closed' && (state.splitting || state.opening || state.landscaping)) ? 'crosshair' : '';
    pullRef.current?.sync();
    const placing = state.kind === 'drawing' && placesPoints(state.mode);
    if (!placing) setCursor(null);
    liveRef.current = placing ? live : null;
    setSketchData(map, state, liveRef.current?.point ?? null, liveRef.current, geometryRef.current);
    syncBlockCuts(map, state, !!homes);
    syncOpenings(map, state);
    syncApartments(map, planned, top, roof);
    syncPlacing(map, state);
  }, [mapRef, mapReady, state, live, geometry, homes, planned, top, roof, ground]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const relabel = () => {
      setSketchData(map, stateRef.current, liveRef.current?.point ?? null, liveRef.current, geometryRef.current);
      syncBlockCuts(map, stateRef.current, !!homesRef.current);
      syncOpenings(map, stateRef.current);
      syncApartments(map, plannedRef.current, topRef.current, roofRef.current);
      syncPlacing(map, stateRef.current);
    };
    map.on('move', relabel);
    return () => {
      map.off('move', relabel);
    };
  }, [mapRef, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    return () => {
      removeSnapPill(map);
      removeEdgeOverlay(map);
      removeBlockOverlay(map);
      removeOpenings(map);
      removeApartments(map);
      removePlacing(map);
    };
  }, [mapRef, mapReady]);

  const frame: StreetEdge | null = useMemo(() => streetEdgeBearing(edges), [edges]);

  const measure: Measure | null = useMemo(() => {
    if (!geometry) return null;
    const f = frame ?? AXIS_FRAME;
    if (state.kind === 'closed') return measureSketch(state.ring, true, geometry, f);
    if (state.kind !== 'drawing' || state.mode === 'form') return null;
    const band = lineOutline(state, cursor);
    if (band) return measureSketch(band, true, geometry, f);
    const path = placesPoints(state.mode) && cursor ? [...state.points, cursor] : state.points;
    return measureSketch(path, false, geometry, f);
  }, [state, cursor, geometry, frame]);

  const footprint: Footprint | null = useMemo(
    () => (state.kind === 'closed' ? builtFootprint(state, geometry) : null),
    [state, geometry],
  );

  const ink = state.kind === 'drawing' ? state.ink : undefined;
  const strokes = ink?.strokes;
  const view = strokes?.length ? ink?.view : undefined;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !view) return;
    return holdView(map, view);
  }, [mapRef, mapReady, view]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !strokes?.length) return;
    syncInk(map, strokes);
    const stop = readFormWhenIdle(map, strokes, geometryRef.current && { parcel: geometryRef.current, others: ringsOf(stateRef.current) }, (form) => dispatch({ type: 'readForm', form }));
    return () => {
      stop();
      removeInk(map);
    };
  }, [mapRef, mapReady, strokes]);

  // The building the strokes show so far, drawn under them until it is built.
  const form = ink?.form ?? null;
  const preview = useMemo(() => {
    if (form?.heightM == null) return null;
    const shown = footprintOf(form.ring, geometry, false);
    return shown.kind === 'ok' ? { rings: shown.rings, ...formSuggestions(form.heightM) } : null;
  }, [form, geometry]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const partsOf = (all: BuiltTier[], selected?: string) => all.flatMap((b) => (b.footprint.kind === 'ok' ? [{ rings: b.footprint.rings, path: b.path, storeys: b.storeys, from: b.from, selected: b.path === selected, roof: b.roof }] : []));
    const onMap = ({ floorM, lowM }: Footing, { datumM }: Ground) => ({ baseM: floorM - datumM, lowM: lowM - datumM });
    const footingAt = (ring: Position[]) => (ground ? onMap(footingOf(ground, ring), ground) : undefined);
    /** On its own level, or taken apart into blocks where it steps down the slope. */
    const stood = (form: Form, own: BuiltBlock[], b: MassBuilding): MassBuilding[] =>
      ground && form.stepped ? standingBlocks(b, own, (path) => onMap(blockFooting(ground, form, path), ground)) : [{ ...b, footing: footingAt(form.ring) }];
    const standing = others.flatMap((o) => stood(o.building, o.blocks, { parts: partsOf(o.tiers), heights: heightsOf(o.building), homes: homesShown ? o.floors : null, heads: o.heads, still: true }));
    if (preview) {
      setMassData(map, [{ footing: form ? footingAt(form.ring) : undefined, parts: [preview], heights: preview.floorHeightM, bare: true }, ...standing], top, roof);
    } else if (state.kind === 'closed' && state.confirmed && footprint?.kind === 'ok') {
      const selected = state.split ? state.selectedBlock : undefined;
      setMassData(map, [...stood(state, blocks ?? [], { parts: partsOf(tiers ?? [], selected), heights: heightsOf(state), homes, heads, bare: state.splitting }), ...standing], top, roof);
    } else {
      setMassData(map, standing, top, roof);
    }
  }, [mapRef, mapReady, state, footprint, blocks, tiers, preview, form, homes, heads, top, roof, others, homesShown, ground]);

  // Only a building that has just been drawn rises; undo, redo and edits show at full height straight away.
  const hasBuilding = state.kind === 'closed';
  const justDrawn = hasBuilding && (design.lastEdit === 'strokeEnd' || design.lastEdit === 'finish');
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !justDrawn) return;
    startRise(map);
    return () => finishRise(map);
  }, [mapRef, mapReady, justDrawn]);

  useAutoSplit(state, justDrawn || design.lastEdit === 'buildForm', ground, groundLoading, dispatch);

  return { state, settled: design.settled, dispatch, measure, footprint, blocks, tiers, others, apartments, streetDeg, frame, penOnly, setPenOnly, canUndo: canUndo(design), canRedo: canRedo(design) };
}
