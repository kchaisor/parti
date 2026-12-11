import type { PolygonGeometry, Position } from '../geo';
import { boxDimensions, boxStoreys, boxRejectNotice, boxRetryable, boxVerdict, type BoxRecognition } from './boxSketch';
import { findBuildingType } from './buildingTypes';
import { DEFAULT_FLOOR_HEIGHT_M, defaultSuggestions, validFloorHeight, validStoreys, type Suggestions } from './mass';
import { polygonAreaM2 } from './measure';
import { canPushPullEdge, dragVertexTarget, hingeEdge, moveVertex, pushPullEdge, signedOffsetAlongNormalM, type PullClamp } from './pushPull';
import { rationalise, type SnapKind } from './rationalise';
import { MIN_OUTLINE_AREA_M2, simplifyStroke } from './simplify';
import { snapRingToOwnTenths, snapRingToStoredLengths } from './snapRing';
import { interpretSketch, type CapturedStroke } from './sketch3d';
import { ringEdgeLengthM } from './edgeLabels';

export type DrawMode = 'polyline' | 'freehand' | 'box';

export interface Snap {
  original: Position[];
  kind: SnapKind;
}

export interface BoxFootprint {
  footprint: Position[];
  snap?: Snap;
}

export interface BoxMass {
  heightM: number;
  widthM: number;
  lengthM: number;
  confidence: number;
  pending: boolean;
  edited?: { storeys?: boolean; floorHeightM?: boolean };
}

export type SketchState =
  | { kind: 'none' }
  | { kind: 'needType' }
  | { kind: 'idle'; buildingType: string; mode: DrawMode; notice?: string; changingType?: boolean }
  | { kind: 'drawing'; buildingType: string; mode: DrawMode; points: Position[]; box?: BoxFootprint; strokes?: CapturedStroke[]; changingType?: boolean }
  | {
      kind: 'closed';
      buildingType: string;
      mode: DrawMode;
      ring: Position[];
      holes?: Position[][];
      courtyard?: 'ask';
      suggestions: Suggestions;
      confirmed: boolean;
      snap?: Snap;
      box?: BoxMass;
      retry?: BoxFootprint;
      notice?: string;
      changingType?: boolean;
      selectedEdge?: number;
      selectedVertex?: number;
      pull?: EdgePull;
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
  | { type: 'strokeEnd' }
  | { type: 'cancel' }
  | { type: 'boxRead'; recognition: BoxRecognition; fallback: Position[] }
  | { type: 'boxAccept' }
  | { type: 'boxDecline' }
  | { type: 'boxRetry' }
  | { type: 'boxSkipHeight' }
  | { type: 'sketchStroke'; stroke: CapturedStroke }
  | { type: 'sketchUndoStroke' }
  | { type: 'sketchBuild' }
  | { type: 'courtyardCut' }
  | { type: 'courtyardSolid' }
  | { type: 'setStoreys'; value: number }
  | { type: 'setFloorHeight'; value: number }
  | { type: 'setTrim'; trim: boolean }
  | { type: 'confirm' }
  | { type: 'undoSnap' }
  | { type: 'redraw' }
  | { type: 'selectEdge'; edge: number | null }
  | ({ type: 'pullStart' } & PullStart)
  | { type: 'pullMove'; point: Position; parcel: PolygonGeometry | null }
  | { type: 'pullEnd' }
  | { type: 'pullCancel' };

export const initialSketch: SketchState = { kind: 'none' };

type Typed = Exclude<SketchState, { kind: 'none' } | { kind: 'needType' }>;

type Closed = Extract<SketchState, { kind: 'closed' }>;

const isEditable = (s: SketchState): s is Closed => s.kind === 'closed' && s.confirmed;

function withoutPull(s: Closed): Closed {
  const { pull, ...rest } = s;
  return pull ? { ...rest, ring: pull.startRing } : rest;
}

function withoutSelection(s: Closed): Closed {
  const { selectedEdge: _edge, selectedVertex: _vertex, ...rest } = withoutPull(s);
  return rest;
}

const validIndex = (i: number, n: number) => Number.isInteger(i) && i >= 0 && i < n;

const pickerOf = (s: Typed): { changingType?: true } => (s.changingType ? { changingType: true } : {});

export const canUndoVertex = (s: SketchState) => s.kind === 'drawing' && s.mode === 'polyline';

export const STROKE_TOO_SMALL = 'That stroke was too small or too flat to make an outline. Try again.';

function outlineOf(stroke: Position[]): { ring: Position[]; snap?: Snap } | null {
  const simplified = simplifyStroke(stroke);
  if (!simplified) return null;
  const snapped = rationalise(simplified);
  const snap: Snap | undefined = snapped.changed && snapped.kind !== 'none' ? { original: simplified, kind: snapped.kind } : undefined;
  return snap ? { ring: snapped.ring, snap } : { ring: simplified };
}

const tidied = <T extends { ring: Position[] }>(outline: T): T => ({ ...outline, ring: snapRingToOwnTenths(outline.ring) });

type Drawing = Extract<SketchState, { kind: 'drawing' }>;

function closedBox(s: Drawing, box: Extract<BoxRecognition, { kind: 'box' }>, pending: boolean): SketchState {
  const { storeys, floorHeightM, widthM, lengthM } = boxDimensions(box.ring, box.heightM, DEFAULT_FLOOR_HEIGHT_M);
  return {
    kind: 'closed',
    buildingType: s.buildingType,
    mode: 'box',
    ring: snapRingToStoredLengths(box.ring, widthM, lengthM),
    suggestions: { ...defaultSuggestions(), storeys, floorHeightM, edited: { storeys: true, floorHeightM: true } },
    confirmed: !pending,
    box: { heightM: box.heightM, widthM, lengthM, confidence: box.confidence, pending },
    ...pickerOf(s),
  };
}

function closedOutline(s: Drawing, mode: DrawMode, outline: { ring: Position[]; snap?: Snap }, notice?: string): SketchState {
  return {
    kind: 'closed',
    buildingType: s.buildingType,
    mode,
    ring: outline.ring,
    suggestions: defaultSuggestions(),
    confirmed: false,
    ...(outline.snap ? { snap: outline.snap } : {}),
    ...(notice ? { notice } : {}),
    ...pickerOf(s),
  };
}

const idleFrom = (s: Drawing, notice?: string): SketchState => ({ kind: 'idle', buildingType: s.buildingType, mode: s.mode, ...(notice ? { notice } : {}), ...pickerOf(s) });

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
        return { ...rest, buildingType: action.id };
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
        return { kind: 'closed', buildingType: state.buildingType, mode: 'polyline', ring: state.points, suggestions: defaultSuggestions(), confirmed: false, ...pickerOf(state) };
      }
      return state;
    case 'strokeStart':
      if (state.kind === 'idle' && (state.mode === 'freehand' || state.mode === 'box')) {
        return { kind: 'drawing', buildingType: state.buildingType, mode: state.mode, points: [action.point] };
      }
      return state;
    case 'strokeMove':
      return state.kind === 'drawing' && (state.mode === 'freehand' || (state.mode === 'box' && !state.box && !state.strokes)) ? { ...state, points: [...state.points, action.point] } : state;
    case 'strokeEnd': {
      if (state.kind !== 'drawing' || (state.mode !== 'freehand' && state.mode !== 'box') || state.box) return state;
      const raw = outlineOf(state.points);
      const outline = raw && state.mode === 'box' ? tidied(raw) : raw;
      if (!outline) return { kind: 'idle', buildingType: state.buildingType, mode: state.mode, notice: STROKE_TOO_SMALL, ...pickerOf(state) };
      if (state.mode === 'box') {
        const { ring, snap } = outline;
        return { kind: 'drawing', buildingType: state.buildingType, mode: 'box', points: [], box: { footprint: ring, ...(snap ? { snap } : {}) }, ...pickerOf(state) };
      }
      return closedOutline(state, 'freehand', outline);
    }
    case 'boxRead': {
      if (state.kind !== 'drawing' || state.mode !== 'box' || !state.box) return state;
      const { recognition } = action;
      const verdict = boxVerdict(recognition);
      if (recognition.kind === 'box' && verdict !== 'reject') return closedBox(state, recognition, verdict === 'ask');
      const notice = recognition.kind === 'notBox' ? boxRejectNotice(recognition.reason) : 'Not read as a box: the strokes were too loose to be sure.';
      const raw = outlineOf(action.fallback);
      const outline = raw && tidied(raw);
      if (!outline) return idleFrom(state, STROKE_TOO_SMALL);
      const closed = closedOutline(state, 'box', outline, notice) as Closed;
      return boxRetryable(recognition) && outline.ring.length === 4
        ? { ...closed, retry: { footprint: outline.ring, ...(outline.snap ? { snap: outline.snap } : {}) } }
        : closed;
    }
    case 'boxRetry':
      return state.kind === 'closed' && state.retry && !state.confirmed
        ? { kind: 'drawing', buildingType: state.buildingType, mode: 'box', points: [], box: state.retry, ...pickerOf(state) }
        : state;
    case 'boxAccept':
      return state.kind === 'closed' && state.box?.pending ? { ...state, confirmed: true, box: { ...state.box, pending: false } } : state;
    case 'boxDecline': {
      if (state.kind !== 'closed' || !state.box?.pending) return state;
      const { box: _box, ...rest } = state;
      return { ...rest, suggestions: { ...defaultSuggestions(), trim: state.suggestions.trim } };
    }
    case 'sketchStroke':
      if (state.kind === 'idle' && state.mode === 'box') return { kind: 'drawing', buildingType: state.buildingType, mode: 'box', points: [], strokes: [action.stroke], ...pickerOf(state) };
      return state.kind === 'drawing' && state.mode === 'box' && state.strokes ? { ...state, strokes: [...state.strokes, action.stroke] } : state;
    case 'sketchUndoStroke':
      if (state.kind !== 'drawing' || state.mode !== 'box' || !state.strokes) return state;
      return state.strokes.length > 1 ? { ...state, strokes: state.strokes.slice(0, -1) } : idleFrom(state);
    case 'sketchBuild': {
      if (state.kind !== 'drawing' || state.mode !== 'box' || !state.strokes) return state;
      const mass = interpretSketch(state.strokes);
      if (!mass) return state;
      const outline = { ring: mass.ring, ...(mass.snap ? { snap: mass.snap } : {}) };
      const courtyard = mass.holes.length ? { holes: mass.holes, courtyard: 'ask' as const } : {};
      if (mass.heightM === null) return { ...(closedOutline(state, 'box', outline) as Closed), ...courtyard };
      const { storeys, floorHeightM } = boxStoreys(mass.heightM, DEFAULT_FLOOR_HEIGHT_M);
      return {
        ...(closedOutline(state, 'box', outline) as Closed),
        ...courtyard,
        suggestions: { ...defaultSuggestions(), storeys, floorHeightM, edited: { storeys: true, floorHeightM: true } },
        confirmed: true,
        box: { heightM: mass.heightM, widthM: ringEdgeLengthM(mass.ring, 0), lengthM: ringEdgeLengthM(mass.ring, 1), confidence: 1, pending: false },
      };
    }
    case 'courtyardCut': {
      if (state.kind !== 'closed' || !state.courtyard) return state;
      const { courtyard: _ask, ...rest } = state;
      return rest;
    }
    case 'courtyardSolid': {
      if (state.kind !== 'closed' || !state.courtyard) return state;
      const { courtyard: _ask, holes: _holes, ...rest } = state;
      return rest;
    }
    case 'boxSkipHeight':
      return state.kind === 'drawing' && state.mode === 'box' && state.box ? closedOutline(state, 'box', { ring: state.box.footprint, ...(state.box.snap ? { snap: state.box.snap } : {}) }) : state;
    case 'cancel':
      return state.kind === 'drawing' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...pickerOf(state) } : state;
    case 'setStoreys':
      return state.kind === 'closed' && validStoreys(action.value)
        ? { ...state, suggestions: { ...state.suggestions, storeys: action.value, edited: { ...state.suggestions.edited, storeys: true } }, ...(state.box ? { box: { ...state.box, edited: { ...state.box.edited, storeys: true } } } : {}) }
        : state;
    case 'setFloorHeight':
      return state.kind === 'closed' && validFloorHeight(action.value)
        ? { ...state, suggestions: { ...state.suggestions, floorHeightM: action.value, edited: { ...state.suggestions.edited, floorHeightM: true } }, ...(state.box ? { box: { ...state.box, edited: { ...state.box.edited, floorHeightM: true } } } : {}) }
        : state;
    case 'setTrim':
      return state.kind === 'closed' ? { ...state, suggestions: { ...state.suggestions, trim: action.trim } } : state;
    case 'confirm':
      return state.kind === 'closed' && !state.confirmed && !state.box?.pending ? { ...state, confirmed: true } : state;
    case 'undoSnap': {
      if (state.kind !== 'closed' || !state.snap || state.pull) return state;
      const { snap, retry: _retry, ...rest } = state;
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
    case 'redraw':
      return state.kind === 'closed' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...pickerOf(state) } : state;
  }
}
