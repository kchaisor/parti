import type { PolygonGeometry, Position } from '../geo';
import { findBuildingType } from './buildingTypes';
import { DEFAULT_STOREYS, defaultSuggestions, validFloorHeight, validStoreys, type Suggestions } from './mass';
import { polygonAreaM2 } from './measure';
import { canPushPullEdge, dragVertexTarget, hingeEdge, moveVertex, pushPullEdge, signedOffsetAlongNormalM, type PullClamp, type PushPullResult } from './pushPull';
import { addCut, blocksOf, isSplit, mapStoreys, maxStoreys, type NewCut, type Split } from './blocks';
import { insideRing } from './clip';
import { useAt, withUse, type UseRule } from './floors';
import { tiersOf, validStep, type StepBack, type Tier } from './stepBacks';
import { roofRuleAt, validPitch, withRoof, type RoofRule } from './roofs';
import type { FloorUse } from './apartmentRules';
import type { FittedForm } from './fitStandards';
import { formSuggestions, type DrawnForm, type FormInk, type HeldView, type InkPoint } from './formInk';
import { localProjector, type Metres } from './projection';
import { setbackGuard, type SetbackLot } from './pullLimits';
import { centreOf, dragShift, dragTurn, furthest, hitsAny, moveBuilding, type Motion } from './placing';
import { LINE_WIDTH_M, bandRing, validLineWidth } from './bandLine';
import { MAX_OPENINGS, cutoutsOf, type Opening } from './openings';
import { tidyGrounds, type Grounds, type GroundTool, type Picked } from './grounds';
import { tidyLayout, type Layout } from './layout';
import { rationalise, type SnapKind } from './rationalise';
import { RIGID_PLACED, rigidOutline } from './rigid';
import { MIN_OUTLINE_AREA_M2, simplifyStroke } from './simplify';
import { alignToSite } from './siteAlign';
import { SNAP_UNCHANGED_M } from './tolerances';

/** 'line': down the middle of a building of a set width. */
export type DrawMode = 'polyline' | 'line' | 'freehand' | 'form';
/** Modes that place one point at a time. */
export const placesPoints = (mode: DrawMode) => mode === 'polyline' || mode === 'line';

export interface Snap {
  original: Position[];
  /** 'turned' when lining up with the site was the only change. */
  kind: SnapKind | 'turned';
  /** Turned to run along and square to the site. */
  lined?: true;
}

/** The other buildings on the lot. */
interface Site {
  others?: Building[];
  /** Where the building being worked on sits among them, so each keeps its number. */
  slot?: number;
  /** The saved option these buildings were opened from or last saved as. */
  option?: string;
  /** What is on the open ground around the buildings. */
  grounds?: Grounds;
}

/** A building being dragged or turned. */
export interface BuildingDrag {
  kind: 'move' | 'turn';
  from: Building;
  startPoint: Position;
  shift: Metres;
  turnDeg: number;
  /** Stopped by the boundary or another building. */
  held: boolean;
}

export type SketchState =
  | { kind: 'none' }
  | { kind: 'needType' }
  | ({ kind: 'idle'; buildingType: string; mode: DrawMode; lineWidthM?: number; notice?: string; changingType?: boolean } & Site)
  | ({ kind: 'drawing'; buildingType: string; mode: DrawMode; lineWidthM?: number; points: Position[]; ink?: FormInk; changingType?: boolean } & Site)
  | ({
      kind: 'closed';
      buildingType: string;
      mode: DrawMode;
      ring: Position[];
      suggestions: Suggestions;
      confirmed: boolean;
      snap?: Snap;
      changingType?: boolean;
      selectedEdge?: number;
      selectedVertex?: number;
      pull?: EdgePull;
      /** Set once the building is split into blocks. suggestions.storeys is then the tallest block. */
      split?: Split;
      /** On a slope, each block's ground floor is set by the ground at its own walls. Left out, the building has one level. */
      stepped?: true;
      selectedBlock?: string;
      /** Where people come in, on the ground. Left out, Parti picks. */
      entrances?: Position[];
      /** What the floors of an apartment building are for, where it isn't apartments. */
      uses?: UseRule[];
      /** Where the upper floors stand further in. */
      steps?: StepBack[];
      /** The form of the roof, where it isn't flat. */
      roofs?: RoofRule[];
      /** Courtyards and notches, through every floor. */
      openings?: Opening[];
      /** What the person has decided about the apartment layout. */
      layout?: Layout;
      /** Lines drawn now cut the building. */
      splitting?: boolean;
      /** Courtyards and notches can be drawn now. */
      opening?: boolean;
      /** The one picked, by its place in `openings`. */
      selectedOpening?: number;
      /** Stairs, lifts and corridors can be dragged now. */
      arranging?: boolean;
      /** Dragging moves and turns the whole building. */
      placing?: boolean;
      drag?: BuildingDrag;
      /** Trees and ground can be drawn now, with this tool. */
      landscaping?: GroundTool;
      /** The tree or piece of ground picked. */
      selectedGround?: Picked;
    } & Site);

interface PullBase {
  startRing: Position[];
  startPoint: Position;
  offsetM: number;
  clamped: PullClamp;
  /** Names the setback that holds the wall. */
  limit?: string;
}

export type PullKind = 'parallel' | 'hinge' | 'vertex';

export type EdgePull = PullBase & ({ kind: 'parallel'; edge: number } | { kind: 'hinge'; edge: number; vertex: number; pivot: number } | { kind: 'vertex'; vertex: number });

export type PullStart = { point: Position } & ({ kind?: 'parallel'; edge: number } | { kind: 'hinge'; edge: number; vertex: number } | { kind: 'vertex'; vertex: number });

export type SketchAction =
  | { type: 'parcelSelected' }
  | { type: 'parcelCleared' }
  | { type: 'chooseType'; id: string }
  | { type: 'openTypePicker' }
  | { type: 'undoVertex' }
  | { type: 'setMode'; mode: DrawMode }
  | { type: 'setLineWidth'; value: number }
  | { type: 'addVertex'; point: Position }
  | { type: 'finish' }
  | { type: 'strokeStart'; point: Position }
  | { type: 'strokeMove'; point: Position }
  /** outline: the loop already cleaned up on screen. null means it was too small. Left out, the stroke is simplified on the ground. */
  | { type: 'strokeEnd'; outline?: { ring: Position[]; curved: boolean; rigid?: Position[] | null } | null; parcel?: PolygonGeometry | null }
  /** 3D sketch: strokes stay on screen until the building they show is built. */
  | { type: 'addStroke'; stroke: InkPoint[]; view: HeldView }
  | { type: 'undoStroke' }
  | { type: 'redoStroke' }
  | { type: 'readForm'; form: DrawnForm | null }
  | { type: 'buildForm' }
  | { type: 'cancel' }
  | { type: 'setStoreys'; value: number }
  | { type: 'stepStoreys'; by: 1 | -1 }
  | { type: 'startSplit' }
  | { type: 'endSplit' }
  | { type: 'addCuts'; cuts: NewCut[] }
  /** Replaces every cut with Parti's own. Heights and uses stay where they were. */
  | { type: 'autoSplit'; split: Split }
  /** Lets each block find its own level on a slope, or puts them all on one. `split` cuts the building first. */
  | { type: 'setStepped'; on: boolean; split?: Split }
  | { type: 'startOpening' }
  | { type: 'endOpening' }
  | { type: 'selectOpening'; index: number | null }
  | { type: 'addOpening'; opening: Opening }
  | { type: 'changeOpening'; index: number; opening: Opening }
  | { type: 'removeOpening'; index: number }
  | { type: 'selectBlock'; path: string | null }
  | { type: 'joinBlocks' }
  /** For every floor, or for one. null gives a floor back the usual height. */
  | { type: 'setFloorHeight'; value: number }
  | { type: 'setOwnHeight'; floor: number; value: number | null }
  | { type: 'setSteps'; steps: StepBack[] }
  /** For a block, or for the whole building. A flat one takes the rule away. */
  | { type: 'setRoof'; rule: RoofRule }
  | { type: 'setPitch'; block?: string; pitchDeg: number }
  | { type: 'setTrim'; trim: boolean }
  | { type: 'confirm' }
  | { type: 'undoSnap' }
  | { type: 'redraw' }
  | { type: 'selectEdge'; edge: number | null }
  | ({ type: 'pullStart' } & PullStart)
  /** Without `setbacks`, only the boundary and other buildings stop the wall. */
  | { type: 'pullMove'; point: Position; parcel: PolygonGeometry | null; setbacks?: SetbackLot }
  | { type: 'pullEnd' }
  | { type: 'pullCancel' }
  | { type: 'applyFit'; form: FittedForm }
  | { type: 'setEntrances'; entrances: Position[] }
  | { type: 'openDesign'; design: SavedDesign }
  | { type: 'setOption'; id: string | null }
  | { type: 'setUse'; floor: number; block?: string; use: FloorUse }
  | { type: 'startArrange' }
  | { type: 'endArrange' }
  /** Where stairs, lifts and corridors go. Anything left out goes back to Parti's pick. */
  | { type: 'setPlaces'; places: Pick<Layout, 'cores' | 'corridors' | 'kept'> }
  | { type: 'setAccess'; access: Layout['access'] }
  | { type: 'setMix'; mix: Pick<Layout, 'mix' | 'minM2'> }
  /** Buildings are counted from 0, in the order of buildingsOf. */
  | { type: 'selectBuilding'; index: number }
  | { type: 'addBuilding' }
  | { type: 'copyBuilding'; shift: Metres }
  | { type: 'removeBuilding' }
  | { type: 'shiftBuildings'; shifts: Metres[] }
  | { type: 'turnBuilding'; byDeg: number; parcel: PolygonGeometry | null }
  | { type: 'startPlacing' }
  | { type: 'endPlacing' }
  | { type: 'dragStart'; kind: BuildingDrag['kind']; point: Position }
  | { type: 'dragMove'; point: Position; parcel: PolygonGeometry | null }
  | { type: 'dragEnd' }
  | { type: 'dragCancel' }
  /** Turns landscaping on with this tool, or off with null. */
  | { type: 'setLandscaping'; tool: GroundTool | null }
  | { type: 'selectGround'; picked: Picked | null }
  | { type: 'setGrounds'; grounds: Grounds; picked?: Picked };


export const initialSketch: SketchState = { kind: 'none' };

type Typed = Exclude<SketchState, { kind: 'none' } | { kind: 'needType' }>;

export type Closed = Extract<SketchState, { kind: 'closed' }>;

/** What gives a building its shape. */
export type Form = Pick<Closed, 'ring' | 'split' | 'steps' | 'uses' | 'roofs' | 'suggestions' | 'openings' | 'stepped'>;

export const splitOf = (s: Form): Split => s.split ?? { storeys: s.suggestions.storeys };
const apartIf = (s: Form, tiers: Tier[]): Tier[] => (s.stepped ? tiers.map((t) => ({ ...t, apart: true })) : tiers);
/** Every part of the building with its own outline and height. */
export const tiersIn = (s: Form) => apartIf(s, tiersOf(s.ring, splitOf(s), s.steps, s.openings));
/** The same with no courtyards or notches, for cuts, which run right across a block. */
export const solidTiersIn = (s: Form) => tiersOf(s.ring, splitOf(s), s.steps);
/** What the courtyards and notches take from a building. */
export const cutoutsIn = (s: Pick<Form, 'ring' | 'openings'>) => cutoutsOf(s.ring, s.openings);

type Passing = 'selectedEdge' | 'selectedVertex' | 'changingType' | 'pull' | 'selectedBlock' | 'splitting' | 'opening' | 'selectedOpening' | 'arranging' | 'placing' | 'drag' | 'landscaping' | 'selectedGround';

/** One building on the lot: the design, without the selection or anything half done. */
export type Building = Omit<Closed, 'kind' | keyof Site | Passing>;

export function buildingOf(s: Closed): Building {
  const { kind: _kind, others: _others, slot: _slot, option: _option, grounds: _grounds, landscaping: _landscaping, selectedGround: _ground, selectedEdge: _edge, selectedVertex: _vertex, changingType: _open, pull: _pull, selectedBlock: _block, splitting: _splitting, opening: _opening, selectedOpening: _picked, arranging: _arranging, placing: _placing, drag: _drag, ...building } = s;
  return building;
}

export const siteOf = (s: SketchState): Site => ({
  ...('others' in s && s.others?.length ? { others: s.others, slot: s.slot ?? s.others.length } : {}),
  ...('option' in s && s.option ? { option: s.option } : {}),
  ...('grounds' in s && s.grounds ? { grounds: s.grounds } : {}),
});

export const othersOf = (s: SketchState): Building[] => siteOf(s).others ?? [];

/** Every building on the lot, in order. The one being worked on is at `slot`. */
export function buildingsOf(s: SketchState): Building[] {
  const { others = [], slot = 0 } = siteOf(s);
  return s.kind === 'closed' ? [...others.slice(0, slot), buildingOf(s), ...others.slice(slot)] : others;
}

export const slotOf = (s: SketchState): number | null => (s.kind === 'closed' ? (siteOf(s).slot ?? 0) : null);

const openBuilding = (all: Building[], slot: number, { option, grounds }: Site): SavedDesign => {
  const others = all.filter((_, i) => i !== slot);
  return { kind: 'closed', ...all[slot], ...(others.length ? { others, slot } : {}), ...(option ? { option } : {}), ...(grounds ? { grounds } : {}) };
};

/** Everything designed on a lot, as it is kept on the device and in options. */
export type SavedDesign = { kind: 'closed' } & Building & Site;

/** Null when nothing has been built. While another building is being drawn, it is the ones already there. */
export function designOf(s: SketchState): SavedDesign | null {
  const all = buildingsOf(s);
  return all.length ? openBuilding(all, slotOf(s) ?? all.length - 1, siteOf(s)) : null;
}

export const ringsOf = (s: SketchState) => othersOf(s).map((b) => b.ring);

const motionOf = (d: BuildingDrag): Motion => ({ shift: d.shift, turnDeg: d.turnDeg, about: centreOf(d.from.ring) });

const guessedStoreys = (s: { buildingType: string }) => findBuildingType(s.buildingType)?.storeys ?? DEFAULT_STOREYS;

const isEditable = (s: SketchState): s is Closed => s.kind === 'closed' && s.confirmed;
const isResting = (s: SketchState): s is Closed => isEditable(s) && !s.pull && !s.drag;

function withoutPull(s: Closed): Closed {
  const { pull, ...rest } = s;
  return pull ? { ...rest, ring: pull.startRing } : rest;
}

function withoutSelection(s: Closed): Closed {
  const { selectedEdge: _edge, selectedVertex: _vertex, ...rest } = withoutPull(s);
  return rest;
}

/** Stores new block heights, keeping suggestions.storeys at the tallest. */
function withSplit(s: Closed, split: Split, edited = true): Closed {
  const storeys = maxStoreys(blocksOf(s.ring, split));
  const suggestions = { ...s.suggestions, storeys, edited: { ...s.suggestions.edited, storeys: edited || s.suggestions.edited.storeys } };
  return { ...s, split, suggestions };
}

/** Cuts the building another way. Each new block takes the storeys, uses and roof of the old one it mostly stands on. */
function recut(s: Closed, cuts: Split): Closed {
  const { selectedBlock: _block, uses, roofs, ...rest } = s;
  const before = blocksOf(s.ring, splitOf(s));
  const { project } = localProjector(s.ring[0]);
  const old = before.map((b) => ({ ...b, ring: b.ring.map(project) }));
  const from = blocksOf(s.ring, cuts).map((b) => {
    const ring = b.ring.map(project);
    const middle: Metres = [0, 1].map((k) => (Math.min(...ring.map((p) => p[k])) + Math.max(...ring.map((p) => p[k]))) / 2) as Metres;
    return { path: b.path, old: old.find((o) => insideRing(middle, o.ring)) ?? old[0] };
  });
  const split = from.reduce<Split>((all, b) => mapStoreys(all, () => b.old.storeys, b.path), cuts);
  const whole = uses?.filter((u) => !u.block);
  const floors = [...new Set(uses?.map((u) => u.floor))];
  const kept = floors.reduce((all, floor) => from.reduce((n, b) => withUse(n, floor, useAt(uses, floor, b.old.path), b.path), all), whole ?? []);
  const over = from.reduce((all, b) => withRoof(all, { ...roofRuleAt(roofs, b.old.path), block: b.path }), roofs?.filter((r) => !r.block) ?? []);
  return withSplit({ ...rest, ...(kept.length ? { uses: kept } : {}), ...(over.length ? { roofs: over } : {}) }, split, false);
}

function withoutSplitting(s: Closed): Closed {
  const { splitting: _splitting, opening: _opening, selectedOpening: _picked, arranging: _arranging, landscaping: _landscaping, selectedGround: _ground, ...rest } = s;
  return rest;
}

function withoutPlacing(s: Closed): Closed {
  const { placing: _placing, drag, ...rest } = s;
  return drag ? { ...rest, ...drag.from } : rest;
}

function withLayout(s: Closed, change: Partial<Layout>): Closed {
  const { layout: old, ...rest } = s;
  const layout = tidyLayout({ ...old, ...change });
  return layout ? { ...rest, layout } : rest;
}

/** Only one of splitting, opening up, arranging and moving is on at a time. */
const withoutTools = (s: Closed) => withoutSplitting(withoutPlacing(s));

const validIndex = (i: number, n: number) => Number.isInteger(i) && i >= 0 && i < n;

/** What stays from one step of drawing to the next: the open picker and the other buildings. */
const carried = (s: Typed): { changingType?: true } & Site => ({ ...(s.changingType ? { changingType: true } : {}), ...siteOf(s) });

export const canUndoVertex = (s: SketchState) => s.kind === 'drawing' && placesPoints(s.mode);

const widthKept = (s: SketchState) => ((s.kind === 'idle' || s.kind === 'drawing') && s.lineWidthM ? { lineWidthM: s.lineWidthM } : {});
export const lineWidthOf = (s: SketchState) => ((s.kind === 'idle' || s.kind === 'drawing') && s.lineWidthM) || LINE_WIDTH_M;
/** The outline a line being drawn makes so far, or null. */
export const lineOutline = (s: SketchState, next: Position | null = null) => (s.kind === 'drawing' && s.mode === 'line' ? bandRing(next ? [...s.points, next] : s.points, lineWidthOf(s)) : null);

/** Squares up a drawn ring, to its rigid shape if it has one. Any other curve stays a curve: squaring it up would flatten it into facets. */
export function squareUp(ring: Position[], curved: boolean, rigid?: Position[] | null): { ring: Position[]; snap?: Snap } {
  if (rigid) return { ring: rigid, snap: { original: ring, kind: rigid.length === 4 ? 'rectangle' : 'squared' } };
  const snapped = curved ? null : rationalise(ring);
  return snapped?.changed && snapped.kind !== 'none' ? { ring: snapped.ring, snap: { original: ring, kind: snapped.kind } } : { ring };
}

/** The lot a building is drawn on, and the outlines of the other buildings there. */
export interface DrawnOn {
  parcel: PolygonGeometry;
  others: Position[][];
}

/** squareUp, then turned to line up with the site. For drawings by hand, where the exact angle is never meant. A curve has no walls to line up. */
export function squareToSite(ring: Position[], curved: boolean, rigid: Position[] | null | undefined, site: DrawnOn | null): { ring: Position[]; snap?: Snap } {
  const drawn = squareUp(ring, curved, rigid);
  const lined = site && (drawn.snap || !curved) ? alignToSite(drawn.ring, site.parcel, site.others) : null;
  return lined ? { ring: lined, snap: { original: ring, kind: drawn.snap?.kind ?? 'turned', lined: true } } : drawn;
}

/** Corners placed one by one are all meant, so squaring may move them but not remove any. */
function squarePlaced(points: Position[]): { ring: Position[]; snap?: Snap } {
  const rigid = rigidOutline(points, RIGID_PLACED);
  if (rigid?.length !== points.length) return squareUp(points, false);
  const { project } = localProjector(points[0]);
  const corners = rigid.map(project);
  const moved = points.map(project).some((p) => corners.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > SNAP_UNCHANGED_M));
  return moved ? squareUp(points, false, rigid) : { ring: points };
}

/** Stops a pulled wall at the next building. An outline already over one moves freely, so it can be pulled off. */
function clearOfOthers(start: Position[], others: Position[][], pull: (t: number) => PushPullResult | null): PushPullResult | null {
  const whole = pull(1);
  if (!whole || !others.length || !hitsAny(whole.ring, others) || hitsAny(start, others)) return whole;
  const held = pull(furthest((t) => {
    const part = pull(t);
    return !!part && !hitsAny(part.ring, others);
  }));
  return held && { ...held, clamped: 'building' };
}

type Pulled = PushPullResult & { limit?: string };
const heldBy = ({ offsetM, clamped, limit }: Pulled) => ({ offsetM, clamped, ...(limit ? { limit } : {}) });

/** Stops a pulled wall at the setbacks. `partway` makes the same pull again, over a share of the distance it got. */
function clearOfSetbacks(s: Closed, action: Extract<SketchAction, { type: 'pullMove' }>, whole: PushPullResult | null, partway: (share: number) => PushPullResult | null): Pulled | null {
  const { parcel, setbacks } = action;
  // Pulling a wall in never takes it closer to a boundary.
  if (!whole || !s.pull || !parcel || !setbacks || (s.pull.kind === 'parallel' && whole.offsetM <= 0)) return whole;
  const kind = findBuildingType(s.buildingType)?.kind;
  const guard = kind && setbackGuard({ ...s, ring: s.pull.startRing }, kind, parcel, setbacks);
  const limit = guard?.(whole.ring);
  if (!guard || !limit) return whole;
  const held = partway(furthest((share) => {
    const part = partway(share);
    return !!part && guard(part.ring) === null;
  }));
  return held && { ...held, clamped: 'setback', limit };
}

export const STROKE_TOO_SMALL = 'That stroke was too small or too flat to make an outline. Try again.';

export function sketchReducer(state: SketchState, action: SketchAction): SketchState {
  switch (action.type) {
    case 'parcelSelected':
      return { kind: 'needType' };
    case 'parcelCleared':
      return { kind: 'none' };
    case 'chooseType':
      if (!findBuildingType(action.id)) return state;
      if (state.kind === 'needType') return { kind: 'idle', buildingType: action.id, mode: 'polyline' };
      if (state.kind === 'idle') return { kind: 'idle', buildingType: action.id, mode: state.mode, ...widthKept(state), ...siteOf(state) };
      if ((state.kind === 'drawing' || state.kind === 'closed') && state.changingType) {
        const { changingType: _open, ...rest } = state;
        const next = { ...rest, buildingType: action.id };
        // Only apartment buildings have a use for each floor.
        if (next.kind === 'closed' && findBuildingType(action.id)?.kind !== 'apartments') delete next.uses;
        // The storeys are still Parti's guess, so guess again for the new type.
        if (next.kind !== 'closed' || next.suggestions.edited.storeys || next.suggestions.drawn || action.id === state.buildingType) return next;
        return { ...next, suggestions: { ...next.suggestions, storeys: guessedStoreys(next) } };
      }
      return state;
    case 'openTypePicker':
      if (state.kind === 'closed') return { ...withoutSelection(state), changingType: true };
      return state.kind === 'idle' || state.kind === 'drawing' ? { ...state, changingType: true } : state;
    case 'undoVertex':
      if (state.kind !== 'drawing' || !placesPoints(state.mode)) return state;
      if (state.points.length > 1) return { ...state, points: state.points.slice(0, -1) };
      return { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...widthKept(state), ...carried(state) };
    case 'setMode':
      return state.kind === 'idle' ? { kind: 'idle', buildingType: state.buildingType, mode: action.mode, ...widthKept(state), ...carried(state) } : state;
    case 'setLineWidth':
      return (state.kind === 'idle' || state.kind === 'drawing') && state.mode === 'line' && validLineWidth(action.value) ? { ...state, lineWidthM: action.value } : state;
    case 'addVertex': {
      if (state.kind === 'idle' && placesPoints(state.mode)) {
        return { kind: 'drawing', buildingType: state.buildingType, mode: state.mode, ...widthKept(state), points: [action.point], ...siteOf(state) };
      }
      if (state.kind === 'drawing' && placesPoints(state.mode)) {
        const last = state.points[state.points.length - 1];
        if (last[0] === action.point[0] && last[1] === action.point[1]) return state;
        return { ...state, points: [...state.points, action.point] };
      }
      return state;
    }
    case 'finish':
      if (state.kind === 'drawing' && state.mode === 'line') {
        const ring = lineOutline(state);
        return ring ? { kind: 'closed', buildingType: state.buildingType, mode: 'line', ring, suggestions: defaultSuggestions(guessedStoreys(state)), confirmed: false, ...carried(state) } : state;
      }
      if (state.kind === 'drawing' && state.mode === 'polyline' && state.points.length >= 3 && polygonAreaM2(state.points) >= MIN_OUTLINE_AREA_M2) {
        const { ring, snap } = squarePlaced(state.points);
        return { kind: 'closed', buildingType: state.buildingType, mode: 'polyline', ring, suggestions: defaultSuggestions(guessedStoreys(state)), confirmed: false, ...(snap ? { snap } : {}), ...carried(state) };
      }
      return state;
    case 'strokeStart':
      if (state.kind === 'idle' && state.mode === 'freehand') {
        return { kind: 'drawing', buildingType: state.buildingType, mode: 'freehand', points: [action.point], ...siteOf(state) };
      }
      return state;
    case 'strokeMove':
      return state.kind === 'drawing' && state.mode === 'freehand' ? { ...state, points: [...state.points, action.point] } : state;
    case 'strokeEnd': {
      if (state.kind !== 'drawing' || state.mode !== 'freehand') return state;
      const { outline } = action;
      const drawn = outline === undefined ? simplifyStroke(state.points) : (outline?.ring ?? null);
      const simplified = drawn && polygonAreaM2(drawn) >= MIN_OUTLINE_AREA_M2 ? drawn : null;
      if (simplified) {
        const { ring, snap } = squareToSite(simplified, !!outline?.curved, outline?.rigid, action.parcel ? { parcel: action.parcel, others: ringsOf(state) } : null);
        return {
          kind: 'closed',
          buildingType: state.buildingType,
          mode: 'freehand',
          ring,
          suggestions: defaultSuggestions(guessedStoreys(state)),
          confirmed: false,
          ...(snap ? { snap } : {}),
          ...carried(state),
        };
      }
      return { kind: 'idle', buildingType: state.buildingType, mode: 'freehand', notice: STROKE_TOO_SMALL, ...carried(state) };
    }
    case 'addStroke': {
      if (state.kind === 'idle' && state.mode === 'form') {
        const ink: FormInk = { strokes: [action.stroke], undone: [], view: action.view, reading: true, form: null };
        return { kind: 'drawing', buildingType: state.buildingType, mode: 'form', points: [], ink, ...carried(state) };
      }
      if (state.kind !== 'drawing' || !state.ink) return state;
      const { ink } = state;
      const view = ink.strokes.length ? ink.view : action.view;
      return { ...state, ink: { ...ink, view, strokes: [...ink.strokes, action.stroke], undone: [], reading: true } };
    }
    case 'undoStroke': {
      if (state.kind !== 'drawing' || !state.ink?.strokes.length) return state;
      const { ink } = state;
      const strokes = ink.strokes.slice(0, -1);
      const left = strokes.length > 0;
      return { ...state, ink: { ...ink, strokes, undone: [ink.strokes[ink.strokes.length - 1], ...ink.undone], reading: left, form: left ? ink.form : null } };
    }
    case 'redoStroke': {
      if (state.kind !== 'drawing' || !state.ink?.undone.length) return state;
      const { ink } = state;
      return { ...state, ink: { ...ink, strokes: [...ink.strokes, ink.undone[0]], undone: ink.undone.slice(1), reading: true } };
    }
    case 'readForm':
      return state.kind === 'drawing' && state.ink?.reading ? { ...state, ink: { ...state.ink, reading: false, form: action.form } } : state;
    case 'buildForm': {
      if (state.kind !== 'drawing' || !state.ink?.form || state.ink.reading) return state;
      const { ring, heightM, snap } = state.ink.form;
      return { kind: 'closed', buildingType: state.buildingType, mode: 'form', ring, suggestions: formSuggestions(heightM, guessedStoreys(state)), confirmed: false, ...(snap ? { snap } : {}), ...carried(state) };
    }
    case 'cancel':
      return state.kind === 'drawing' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...widthKept(state), ...carried(state) } : state;
    case 'setStoreys':
      if (state.kind === 'closed' && isSplit(state.split) && validStoreys(action.value)) {
        return withSplit(state, mapStoreys(state.split, () => action.value, state.selectedBlock));
      }
      return state.kind === 'closed' && validStoreys(action.value)
        ? { ...state, suggestions: { ...state.suggestions, storeys: action.value, edited: { ...state.suggestions.edited, storeys: true } } }
        : state;
    case 'stepStoreys': {
      if (state.kind !== 'closed') return state;
      const step = (n: number) => Math.max(1, n + action.by);
      if (isSplit(state.split)) return withSplit(state, mapStoreys(state.split, step, state.selectedBlock));
      return sketchReducer(state, { type: 'setStoreys', value: step(state.suggestions.storeys) });
    }
    case 'startSplit':
      return isResting(state) ? { ...withoutTools(withoutSelection(state)), splitting: true } : state;
    case 'endSplit':
      return state.kind === 'closed' && state.splitting ? withoutSplitting(state) : state;
    case 'addCuts': {
      if (!isEditable(state) || !action.cuts.length) return state;
      const split = action.cuts.reduce<Split>(addCut, splitOf(state));
      const { selectedBlock: _block, ...rest } = state;
      return { ...rest, split };
    }
    case 'autoSplit': {
      if (!isEditable(state)) return state;
      const next = recut(state, action.split);
      return JSON.stringify(next.split) === JSON.stringify(state.split) ? state : next;
    }
    case 'setStepped': {
      if (!isEditable(state)) return state;
      const { stepped, ...rest } = action.split ? recut(state, action.split) : state;
      // One block has nothing to step from.
      const on = action.on && isSplit(rest.split);
      if (!!stepped === on && JSON.stringify(rest.split) === JSON.stringify(state.split)) return state;
      return on ? { ...rest, stepped: true } : rest;
    }
    case 'startOpening': {
      if (!isResting(state)) return state;
      const { selectedBlock: _block, ...rest } = withoutTools(withoutSelection(state));
      return { ...rest, opening: true };
    }
    case 'endOpening':
      return state.kind === 'closed' && state.opening ? withoutSplitting(state) : state;
    case 'selectOpening': {
      if (!isResting(state) || !state.opening || (action.index !== null && !validIndex(action.index, state.openings?.length ?? 0))) return state;
      const { selectedOpening: _picked, ...rest } = state;
      return action.index === null ? rest : { ...rest, selectedOpening: action.index };
    }
    case 'addOpening': {
      const all = state.kind === 'closed' ? (state.openings ?? []) : [];
      if (!isResting(state) || all.length >= MAX_OPENINGS) return state;
      return { ...state, openings: [...all, action.opening], ...(state.opening ? { selectedOpening: all.length } : {}) };
    }
    case 'changeOpening': {
      if (!isResting(state) || !state.openings || !validIndex(action.index, state.openings.length)) return state;
      return { ...state, openings: state.openings.map((o, i) => (i === action.index ? action.opening : o)) };
    }
    case 'removeOpening': {
      if (!isResting(state) || !state.openings || !validIndex(action.index, state.openings.length)) return state;
      const { openings, selectedOpening: _picked, ...rest } = state;
      const left = openings.filter((_, i) => i !== action.index);
      return left.length ? { ...rest, openings: left } : rest;
    }
    case 'selectBlock': {
      if (!isResting(state) || !isSplit(state.split)) return state;
      const { selectedBlock: _block, ...rest } = withoutSplitting(withoutSelection(state));
      return action.path === null ? rest : { ...rest, selectedBlock: action.path };
    }
    case 'joinBlocks': {
      if (!isEditable(state) || !state.split) return state;
      const { split: _split, stepped: _stepped, selectedBlock: _block, uses, roofs, ...rest } = state;
      const whole = uses?.filter((u) => !u.block);
      const roof = roofs?.filter((r) => !r.block);
      return { ...rest, ...(whole?.length ? { uses: whole } : {}), ...(roof?.length ? { roofs: roof } : {}) };
    }
    case 'setFloorHeight':
      return state.kind === 'closed' && validFloorHeight(action.value)
        ? { ...state, suggestions: { ...state.suggestions, floorHeightM: action.value, edited: { ...state.suggestions.edited, floorHeightM: true } } }
        : state;
    case 'setOwnHeight': {
      if (state.kind !== 'closed' || !validStoreys(action.floor) || (action.value !== null && !validFloorHeight(action.value))) return state;
      const { ownHeights, ...suggestions } = state.suggestions;
      const { [action.floor]: before, ...others } = ownHeights ?? {};
      if (before === (action.value ?? undefined)) return state;
      const next = action.value === null ? others : { ...others, [action.floor]: action.value };
      return { ...state, suggestions: Object.keys(next).length ? { ...suggestions, ownHeights: next } : suggestions };
    }
    case 'setSteps': {
      if (!isResting(state) || !action.steps.every((s) => validStep(s.depthM) && Number.isInteger(s.from) && s.from >= 2)) return state;
      const { steps: _steps, ...rest } = state;
      return action.steps.length ? { ...rest, steps: action.steps } : rest;
    }
    case 'setRoof': {
      if (!isResting(state) || (action.rule.form !== 'flat' && !validPitch(action.rule.pitchDeg))) return state;
      const { roofs: before, ...rest } = state;
      const roofs = withRoof(before, action.rule);
      if (JSON.stringify(roofs) === JSON.stringify(before ?? [])) return state;
      return roofs.length ? { ...rest, roofs } : rest;
    }
    case 'setPitch': {
      const rule = state.kind === 'closed' && roofRuleAt(state.roofs, action.block);
      return rule && rule.form !== 'flat' ? sketchReducer(state, { type: 'setRoof', rule: { ...rule, block: action.block, pitchDeg: action.pitchDeg } }) : state;
    }
    case 'setTrim':
      return state.kind === 'closed' ? { ...state, suggestions: { ...state.suggestions, trim: action.trim } } : state;
    case 'confirm':
      return state.kind === 'closed' && !state.confirmed ? { ...state, confirmed: true } : state;
    case 'undoSnap': {
      if (state.kind !== 'closed' || !state.snap || state.pull) return state;
      const { snap, ...rest } = state;
      return { ...rest, ring: snap.original };
    }
    case 'selectEdge': {
      if (!isResting(state)) return state;
      if (action.edge === null) return state.selectedEdge === undefined && state.selectedVertex === undefined ? state : withoutSelection(state);
      if (!validIndex(action.edge, state.ring.length)) return state;
      const { selectedVertex: _vertex, ...rest } = state;
      return { ...rest, selectedEdge: action.edge };
    }
    case 'pullStart': {
      if (!isResting(state)) return state;
      const { selectedEdge: _edge, selectedVertex: _vertex, ...rest } = state;
      const n = state.ring.length;
      const base = { startRing: state.ring, startPoint: action.point, offsetM: 0, clamped: 'none' as const };
      if (action.kind === 'vertex') {
        if (!validIndex(action.vertex, n)) return state;
        return { ...rest, selectedVertex: action.vertex, pull: { ...base, kind: 'vertex', vertex: action.vertex } };
      }
      if (!validIndex(action.edge, n)) return state;
      if (action.kind === 'hinge') {
        const next = (action.edge + 1) % n;
        if (action.vertex !== action.edge && action.vertex !== next) return state;
        const pivot = action.vertex === action.edge ? next : action.edge;
        return { ...rest, selectedEdge: action.edge, pull: { ...base, kind: 'hinge', edge: action.edge, vertex: action.vertex, pivot } };
      }
      if (!canPushPullEdge(state.ring, action.edge)) return state;
      return { ...rest, selectedEdge: action.edge, pull: { ...base, kind: 'parallel', edge: action.edge } };
    }
    case 'pullMove': {
      if (!isEditable(state) || !state.pull) return state;
      const { limit: _limit, ...pull } = state.pull;
      const { startRing } = pull;
      if (pull.kind === 'parallel') {
        const slide = (t: number) => pushPullEdge(startRing, pull.edge, t * signedOffsetAlongNormalM(startRing, pull.edge, pull.startPoint, action.point), action.parcel);
        const whole = clearOfOthers(startRing, ringsOf(state), slide);
        const moved = clearOfSetbacks(state, action, whole, (share) => pushPullEdge(startRing, pull.edge, share * (whole?.offsetM ?? 0), action.parcel));
        const next: EdgePull = moved ? { ...pull, ...heldBy(moved) } : { ...pull, offsetM: 0, clamped: 'min-size' };
        return { ...state, ring: moved ? moved.ring : startRing, pull: next };
      }
      const { startPoint: [x, y] } = pull;
      const moveTo = (target: Position) => (pull.kind === 'hinge' ? hingeEdge(startRing, pull.edge, pull.vertex, target, action.parcel) : moveVertex(startRing, pull.vertex, target, action.parcel));
      const whole = clearOfOthers(startRing, ringsOf(state), (t) => moveTo(dragVertexTarget(startRing, pull.vertex, pull.startPoint, [x + t * (action.point[0] - x), y + t * (action.point[1] - y)])));
      const [from, to] = [startRing[pull.vertex], whole?.ring[pull.vertex] ?? startRing[pull.vertex]];
      const moved = clearOfSetbacks(state, action, whole, (share) => moveTo([from[0] + share * (to[0] - from[0]), from[1] + share * (to[1] - from[1])]));
      return moved ? { ...state, ring: moved.ring, pull: { ...pull, ...heldBy(moved) } } : state;
    }
    case 'pullEnd': {
      if (!isEditable(state) || !state.pull) return state;
      const { pull, snap, ...rest } = state;
      return pull.offsetM !== 0 || !snap ? rest : { ...rest, snap };
    }
    case 'pullCancel':
      return isEditable(state) && state.pull ? withoutPull(state) : state;
    case 'applyFit': {
      if (!isResting(state)) return state;
      const { snap: _snap, ...rest } = withoutSplitting(withoutSelection(state));
      const { ring, split, storeys } = action.form;
      const { suggestions } = state;
      const lowered = storeys === suggestions.storeys ? suggestions : { ...suggestions, storeys, edited: { ...suggestions.edited, storeys: true } };
      return { ...rest, ring, suggestions: lowered, ...(split ? { split } : {}) };
    }
    case 'setEntrances':
      return isResting(state) && action.entrances.length ? { ...state, entrances: action.entrances } : state;
    case 'setUse': {
      if (!isResting(state)) return state;
      const { uses: before, ...rest } = state;
      // Townhouses are all or nothing, so giving one block another use ends them.
      const kept = action.block && useAt(before, action.floor) === 'townhouses' ? withUse(before, action.floor, 'apartments') : before;
      const uses = withUse(kept, action.floor, action.use, action.use === 'townhouses' ? '' : action.block);
      const same = uses.length === (before?.length ?? 0) && uses.every((u) => before!.includes(u));
      return same ? state : uses.length ? { ...rest, uses } : rest;
    }
    case 'startArrange':
      return isResting(state) ? { ...withoutTools(withoutSelection(state)), arranging: true } : state;
    case 'endArrange':
      return state.kind === 'closed' && state.arranging ? withoutSplitting(state) : state;
    case 'setPlaces':
      return isResting(state) ? withLayout(state, { cores: undefined, corridors: undefined, kept: undefined, ...action.places }) : state;
    case 'setAccess': {
      if (!isResting(state) || state.layout?.access === action.access) return state;
      // Ways in were placed for the other layout. Every stair needs its own.
      const { entrances: _entrances, ...rest } = withoutTools(state);
      return withLayout(rest, { access: action.access });
    }
    case 'setMix':
      return isResting(state) ? withLayout(state, { mix: undefined, minM2: undefined, ...action.mix }) : state;
    case 'selectBuilding': {
      if (state.kind !== 'closed' && state.kind !== 'idle') return state;
      const all = buildingsOf(state);
      if (!validIndex(action.index, all.length) || action.index === slotOf(state) || (state.kind === 'closed' && !isResting(state))) return state;
      const next = openBuilding(all, action.index, siteOf(state));
      return state.kind === 'closed' && state.placing ? { ...next, placing: true } : next;
    }
    case 'addBuilding': {
      if (!isResting(state)) return state;
      const others = buildingsOf(state);
      return { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...siteOf(state), others, slot: others.length };
    }
    case 'copyBuilding': {
      if (!isResting(state)) return state;
      const all = buildingsOf(state);
      const copy = moveBuilding(buildingOf(state), { shift: action.shift, turnDeg: 0, about: state.ring[0] });
      return { ...openBuilding([...all, copy], all.length, siteOf(state)), placing: true };
    }
    case 'removeBuilding': {
      const slot = slotOf(state);
      if (!isResting(state) || slot === null) return state;
      const left = othersOf(state);
      if (!left.length) return sketchReducer(state, { type: 'redraw' });
      return openBuilding(left, Math.min(slot, left.length - 1), siteOf(state));
    }
    case 'shiftBuildings': {
      const slot = slotOf(state);
      if (!isResting(state) || slot === null) return state;
      const all = buildingsOf(state).map((b, i) => {
        const shift = action.shifts[i];
        return shift && (shift[0] || shift[1]) ? moveBuilding(b, { shift, turnDeg: 0, about: b.ring[0] }) : b;
      });
      const { others: _others, slot: _slot, ...rest } = state;
      return { ...rest, ...openBuilding(all, slot, siteOf(state)) };
    }
    case 'turnBuilding': {
      if (!isResting(state)) return state;
      const { turnDeg } = dragTurn(state.ring, 0, action.byDeg, action.parcel, ringsOf(state), false);
      return Math.abs(turnDeg) < 0.01 ? state : moveBuilding(state, { shift: [0, 0], turnDeg, about: centreOf(state.ring) });
    }
    case 'startPlacing': {
      if (!isResting(state)) return state;
      const { selectedBlock: _block, ...rest } = withoutSplitting(withoutSelection(state));
      return { ...rest, placing: true };
    }
    case 'endPlacing':
      return state.kind === 'closed' && state.placing ? withoutPlacing(state) : state;
    case 'dragStart':
      return isResting(state) && state.placing ? { ...state, drag: { kind: action.kind, from: buildingOf(state), startPoint: action.point, shift: [0, 0], turnDeg: 0, held: false } } : state;
    case 'dragMove': {
      if (!isEditable(state) || !state.drag) return state;
      const { drag } = state;
      const { ring } = drag.from;
      const { project } = localProjector(centreOf(ring));
      const [a, b] = [project(drag.startPoint), project(action.point)];
      let next: BuildingDrag;
      if (drag.kind === 'move') {
        next = { ...drag, ...dragShift(ring, drag.shift, [b[0] - a[0], b[1] - a[1]], action.parcel, ringsOf(state)) };
      } else {
        const swept = ((Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0])) * 180) / Math.PI;
        // Stay on the same lap, so passing half a turn does not spin the building back.
        const want = swept + 360 * Math.round((drag.turnDeg - swept) / 360);
        next = { ...drag, ...dragTurn(ring, drag.turnDeg, want, action.parcel, ringsOf(state)) };
      }
      return { ...state, ...moveBuilding(drag.from, motionOf(next)), drag: next };
    }
    case 'dragEnd': {
      if (state.kind !== 'closed' || !state.drag) return state;
      const { drag, ...rest } = state;
      return drag.shift[0] || drag.shift[1] || drag.turnDeg ? rest : { ...rest, ...drag.from };
    }
    case 'dragCancel': {
      if (state.kind !== 'closed' || !state.drag) return state;
      const { drag, ...rest } = state;
      return { ...rest, ...drag.from };
    }
    case 'setLandscaping': {
      if (!isResting(state) || (!action.tool && !state.landscaping)) return state;
      if (!action.tool) return withoutSplitting(state);
      const { selectedBlock: _block, ...rest } = withoutTools(withoutSelection(state));
      return { ...rest, landscaping: action.tool };
    }
    case 'selectGround': {
      if (!isResting(state) || !state.landscaping) return state;
      const { selectedGround: _ground, ...rest } = state;
      return action.picked ? { ...rest, selectedGround: action.picked } : rest;
    }
    case 'setGrounds': {
      if (!isResting(state)) return state;
      const { grounds: _before, selectedGround: _ground, ...rest } = state;
      const grounds = tidyGrounds(action.grounds);
      return { ...rest, ...(grounds ? { grounds } : {}), ...(action.picked && state.landscaping ? { selectedGround: action.picked } : {}) };
    }
    case 'openDesign':
      return state.kind === 'none' ? state : action.design;
    case 'setOption': {
      if (state.kind !== 'closed' && state.kind !== 'idle') return state;
      const { option: _option, ...rest } = state;
      return action.id === null ? rest : { ...rest, option: action.id };
    }
    case 'redraw':
      return state.kind === 'closed' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...carried(state) } : state;
  }
}
