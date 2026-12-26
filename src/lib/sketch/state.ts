import type { PolygonGeometry, Position } from '../geo';
import { findBuildingType } from './buildingTypes';
import { DEFAULT_STOREYS, defaultSuggestions, validFloorHeight, validStoreys, type Suggestions } from './mass';
import { polygonAreaM2 } from './measure';
import { canPushPullEdge, dragVertexTarget, hingeEdge, moveVertex, pushPullEdge, signedOffsetAlongNormalM, type PullClamp } from './pushPull';
import { addCut, blocksOf, isSplit, mapStoreys, maxStoreys, type NewCut, type Split } from './blocks';
import { useAt, withUse, type UseRule } from './floors';
import { tiersOf, validStep, type StepBack } from './stepBacks';
import type { FloorUse } from './apartmentRules';
import type { FittedForm } from './fitStandards';
import { formSuggestions, type DrawnForm, type FormInk, type HeldView, type InkPoint } from './formInk';
import { tidyLayout, type Layout } from './layout';
import { localProjector } from './projection';
import { rationalise, type SnapKind } from './rationalise';
import { RIGID_PLACED, rigidOutline } from './rigid';
import { MIN_OUTLINE_AREA_M2, simplifyStroke } from './simplify';
import { SNAP_UNCHANGED_M } from './tolerances';

export type DrawMode = 'polyline' | 'freehand' | 'form';

export interface Snap {
  original: Position[];
  kind: SnapKind;
}

export type SketchState =
  | { kind: 'none' }
  | { kind: 'needType' }
  | { kind: 'idle'; buildingType: string; mode: DrawMode; notice?: string; changingType?: boolean }
  | { kind: 'drawing'; buildingType: string; mode: DrawMode; points: Position[]; ink?: FormInk; changingType?: boolean }
  | {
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
      selectedBlock?: string;
      /** Where people come in, on the ground. Left out, Parti picks. */
      entrances?: Position[];
      /** What the floors of an apartment building are for, where it isn't apartments. */
      uses?: UseRule[];
      /** Where the upper floors stand further in. */
      steps?: StepBack[];
      /** What the person has decided about the apartment layout. */
      layout?: Layout;
      /** Lines drawn now cut the building. */
      splitting?: boolean;
      /** Stairs, lifts and corridors can be dragged now. */
      arranging?: boolean;
    };

interface PullBase {
  startRing: Position[];
  startPoint: Position;
  offsetM: number;
  clamped: PullClamp;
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
  | { type: 'addVertex'; point: Position }
  | { type: 'finish' }
  | { type: 'strokeStart'; point: Position }
  | { type: 'strokeMove'; point: Position }
  /** outline: the loop already cleaned up on screen. null means it was too small. Left out, the stroke is simplified on the ground. */
  | { type: 'strokeEnd'; outline?: { ring: Position[]; curved: boolean; rigid?: Position[] | null } | null }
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
  | { type: 'selectBlock'; path: string | null }
  | { type: 'joinBlocks' }
  /** For every floor, or for one. null gives a floor back the usual height. */
  | { type: 'setFloorHeight'; value: number }
  | { type: 'setOwnHeight'; floor: number; value: number | null }
  | { type: 'setSteps'; steps: StepBack[] }
  | { type: 'setTrim'; trim: boolean }
  | { type: 'confirm' }
  | { type: 'undoSnap' }
  | { type: 'redraw' }
  | { type: 'selectEdge'; edge: number | null }
  | ({ type: 'pullStart' } & PullStart)
  | { type: 'pullMove'; point: Position; parcel: PolygonGeometry | null }
  | { type: 'pullEnd' }
  | { type: 'pullCancel' }
  | { type: 'applyFit'; form: FittedForm }
  | { type: 'setEntrances'; entrances: Position[] }
  | { type: 'setUse'; floor: number; block?: string; use: FloorUse }
  | { type: 'startArrange' }
  | { type: 'endArrange' }
  /** Where stairs, lifts and corridors go. Anything left out goes back to Parti's pick. */
  | { type: 'setPlaces'; places: Pick<Layout, 'cores' | 'corridors' | 'kept'> }
  | { type: 'setMix'; mix: Pick<Layout, 'mix' | 'minM2'> };

export const initialSketch: SketchState = { kind: 'none' };

type Typed = Exclude<SketchState, { kind: 'none' } | { kind: 'needType' }>;

export type Closed = Extract<SketchState, { kind: 'closed' }>;

export const splitOf = (s: Closed): Split => s.split ?? { storeys: s.suggestions.storeys };
/** Every part of the building with its own outline and height. */
export const tiersIn = (s: Closed) => tiersOf(s.ring, splitOf(s), s.steps);

const guessedStoreys = (s: { buildingType: string }) => findBuildingType(s.buildingType)?.storeys ?? DEFAULT_STOREYS;

const isEditable = (s: SketchState): s is Closed => s.kind === 'closed' && s.confirmed;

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

function withoutSplitting(s: Closed): Closed {
  const { splitting: _splitting, arranging: _arranging, ...rest } = s;
  return rest;
}

function withLayout(s: Closed, change: Partial<Layout>): Closed {
  const { layout: old, ...rest } = s;
  const layout = tidyLayout({ ...old, ...change });
  return layout ? { ...rest, layout } : rest;
}

const validIndex = (i: number, n: number) => Number.isInteger(i) && i >= 0 && i < n;

const pickerOf = (s: Typed): { changingType?: true } => (s.changingType ? { changingType: true } : {});

export const canUndoVertex = (s: SketchState) => s.kind === 'drawing' && s.mode === 'polyline';

/** Squares up a drawn ring, to its rigid shape if it has one. Any other curve stays a curve: squaring it up would flatten it into facets. */
export function squareUp(ring: Position[], curved: boolean, rigid?: Position[] | null): { ring: Position[]; snap?: Snap } {
  if (rigid) return { ring: rigid, snap: { original: ring, kind: rigid.length === 4 ? 'rectangle' : 'squared' } };
  const snapped = curved ? null : rationalise(ring);
  return snapped?.changed && snapped.kind !== 'none' ? { ring: snapped.ring, snap: { original: ring, kind: snapped.kind } } : { ring };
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
      if (state.kind === 'idle') return { kind: 'idle', buildingType: action.id, mode: state.mode };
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
      if (state.kind !== 'drawing' || state.mode !== 'polyline') return state;
      if (state.points.length > 1) return { ...state, points: state.points.slice(0, -1) };
      return { kind: 'idle', buildingType: state.buildingType, mode: 'polyline', ...pickerOf(state) };
    case 'setMode':
      return state.kind === 'idle' ? { kind: 'idle', buildingType: state.buildingType, mode: action.mode, ...pickerOf(state) } : state;
    case 'addVertex': {
      if (state.kind === 'idle' && state.mode === 'polyline') {
        return { kind: 'drawing', buildingType: state.buildingType, mode: 'polyline', points: [action.point] };
      }
      if (state.kind === 'drawing' && state.mode === 'polyline') {
        const last = state.points[state.points.length - 1];
        if (last[0] === action.point[0] && last[1] === action.point[1]) return state;
        return { ...state, points: [...state.points, action.point] };
      }
      return state;
    }
    case 'finish':
      if (state.kind === 'drawing' && state.mode === 'polyline' && state.points.length >= 3 && polygonAreaM2(state.points) >= MIN_OUTLINE_AREA_M2) {
        const { ring, snap } = squarePlaced(state.points);
        return { kind: 'closed', buildingType: state.buildingType, mode: 'polyline', ring, suggestions: defaultSuggestions(guessedStoreys(state)), confirmed: false, ...(snap ? { snap } : {}), ...pickerOf(state) };
      }
      return state;
    case 'strokeStart':
      if (state.kind === 'idle' && state.mode === 'freehand') {
        return { kind: 'drawing', buildingType: state.buildingType, mode: 'freehand', points: [action.point] };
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
        const { ring, snap } = squareUp(simplified, !!outline?.curved, outline?.rigid);
        return {
          kind: 'closed',
          buildingType: state.buildingType,
          mode: 'freehand',
          ring,
          suggestions: defaultSuggestions(guessedStoreys(state)),
          confirmed: false,
          ...(snap ? { snap } : {}),
          ...pickerOf(state),
        };
      }
      return { kind: 'idle', buildingType: state.buildingType, mode: 'freehand', notice: STROKE_TOO_SMALL, ...pickerOf(state) };
    }
    case 'addStroke': {
      if (state.kind === 'idle' && state.mode === 'form') {
        const ink: FormInk = { strokes: [action.stroke], undone: [], view: action.view, reading: true, form: null };
        return { kind: 'drawing', buildingType: state.buildingType, mode: 'form', points: [], ink, ...pickerOf(state) };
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
      return { kind: 'closed', buildingType: state.buildingType, mode: 'form', ring, suggestions: formSuggestions(heightM, guessedStoreys(state)), confirmed: false, ...(snap ? { snap } : {}), ...pickerOf(state) };
    }
    case 'cancel':
      return state.kind === 'drawing' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...pickerOf(state) } : state;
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
      return isEditable(state) && !state.pull ? { ...withoutSplitting(withoutSelection(state)), splitting: true } : state;
    case 'endSplit':
      return state.kind === 'closed' && state.splitting ? withoutSplitting(state) : state;
    case 'addCuts': {
      if (!isEditable(state) || !action.cuts.length) return state;
      const split = action.cuts.reduce<Split>(addCut, splitOf(state));
      const { selectedBlock: _block, ...rest } = state;
      return { ...rest, split };
    }
    case 'selectBlock': {
      if (!isEditable(state) || !isSplit(state.split) || state.pull) return state;
      const { selectedBlock: _block, ...rest } = withoutSplitting(withoutSelection(state));
      return action.path === null ? rest : { ...rest, selectedBlock: action.path };
    }
    case 'joinBlocks': {
      if (!isEditable(state) || !state.split) return state;
      const { split: _split, selectedBlock: _block, uses, ...rest } = state;
      const whole = uses?.filter((u) => !u.block);
      return whole?.length ? { ...rest, uses: whole } : rest;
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
      if (!isEditable(state) || state.pull || !action.steps.every((s) => validStep(s.depthM) && Number.isInteger(s.from) && s.from >= 2)) return state;
      const { steps: _steps, ...rest } = state;
      return action.steps.length ? { ...rest, steps: action.steps } : rest;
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
      if (!isEditable(state) || state.pull) return state;
      if (action.edge === null) return state.selectedEdge === undefined && state.selectedVertex === undefined ? state : withoutSelection(state);
      if (!validIndex(action.edge, state.ring.length)) return state;
      const { selectedVertex: _vertex, ...rest } = state;
      return { ...rest, selectedEdge: action.edge };
    }
    case 'pullStart': {
      if (!isEditable(state) || state.pull) return state;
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
      const { pull } = state;
      const { startRing } = pull;
      if (pull.kind === 'parallel') {
        const moved = pushPullEdge(startRing, pull.edge, signedOffsetAlongNormalM(startRing, pull.edge, pull.startPoint, action.point), action.parcel);
        const next: EdgePull = moved ? { ...pull, offsetM: moved.offsetM, clamped: moved.clamped } : { ...pull, offsetM: 0, clamped: 'min-size' };
        return { ...state, ring: moved ? moved.ring : startRing, pull: next };
      }
      const target = dragVertexTarget(startRing, pull.vertex, pull.startPoint, action.point);
      const moved = pull.kind === 'hinge' ? hingeEdge(startRing, pull.edge, pull.vertex, target, action.parcel) : moveVertex(startRing, pull.vertex, target, action.parcel);
      return moved ? { ...state, ring: moved.ring, pull: { ...pull, offsetM: moved.offsetM, clamped: moved.clamped } } : state;
    }
    case 'pullEnd': {
      if (!isEditable(state) || !state.pull) return state;
      const { pull, snap, ...rest } = state;
      return pull.offsetM !== 0 || !snap ? rest : { ...rest, snap };
    }
    case 'pullCancel':
      return isEditable(state) && state.pull ? withoutPull(state) : state;
    case 'applyFit': {
      if (!isEditable(state) || state.pull) return state;
      const { snap: _snap, splitting: _splitting, arranging: _arranging, ...rest } = withoutSelection(state);
      const { ring, split, storeys } = action.form;
      const { suggestions } = state;
      const lowered = storeys === suggestions.storeys ? suggestions : { ...suggestions, storeys, edited: { ...suggestions.edited, storeys: true } };
      return { ...rest, ring, suggestions: lowered, ...(split ? { split } : {}) };
    }
    case 'setEntrances':
      return isEditable(state) && !state.pull && action.entrances.length ? { ...state, entrances: action.entrances } : state;
    case 'setUse': {
      if (!isEditable(state) || state.pull) return state;
      const { uses: before, ...rest } = state;
      // Townhouses are all or nothing, so giving one block another use ends them.
      const kept = action.block && useAt(before, action.floor) === 'townhouses' ? withUse(before, action.floor, 'apartments') : before;
      const uses = withUse(kept, action.floor, action.use, action.use === 'townhouses' ? '' : action.block);
      const same = uses.length === (before?.length ?? 0) && uses.every((u) => before!.includes(u));
      return same ? state : uses.length ? { ...rest, uses } : rest;
    }
    case 'startArrange':
      return isEditable(state) && !state.pull ? { ...withoutSplitting(withoutSelection(state)), arranging: true } : state;
    case 'endArrange':
      return state.kind === 'closed' && state.arranging ? withoutSplitting(state) : state;
    case 'setPlaces':
      return isEditable(state) && !state.pull ? withLayout(state, { cores: undefined, corridors: undefined, kept: undefined, ...action.places }) : state;
    case 'setMix':
      return isEditable(state) && !state.pull ? withLayout(state, { mix: undefined, minM2: undefined, ...action.mix }) : state;
    case 'redraw':
      return state.kind === 'closed' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...pickerOf(state) } : state;
  }
}
