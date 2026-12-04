import type { PolygonGeometry, Position } from '../geo';
import { findBuildingType } from './buildingTypes';
import { defaultSuggestions, validFloorHeight, validStoreys, type Suggestions } from './mass';
import { polygonAreaM2 } from './measure';
import { canPushPullEdge, pushPullEdge, signedOffsetAlongNormalM, type PullClamp } from './pushPull';
import { rationalise, type SnapKind } from './rationalise';
import { MIN_OUTLINE_AREA_M2, simplifyStroke } from './simplify';

export type DrawMode = 'polyline' | 'freehand';

export interface Snap {
  original: Position[];
  kind: SnapKind;
}

export type SketchState =
  | { kind: 'none' }
  | { kind: 'needType' }
  | { kind: 'idle'; buildingType: string; mode: DrawMode; notice?: string; changingType?: boolean }
  | { kind: 'drawing'; buildingType: string; mode: DrawMode; points: Position[]; changingType?: boolean }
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
      pull?: EdgePull;
    };

export interface EdgePull {
  edge: number;
  startRing: Position[];
  startPoint: Position;
  offsetM: number;
  clamped: PullClamp;
}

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
  | { type: 'setStoreys'; value: number }
  | { type: 'setFloorHeight'; value: number }
  | { type: 'setTrim'; trim: boolean }
  | { type: 'confirm' }
  | { type: 'undoSnap' }
  | { type: 'redraw' }
  | { type: 'selectEdge'; edge: number | null }
  | { type: 'pullStart'; edge: number; point: Position }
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
  const { selectedEdge: _edge, ...rest } = withoutPull(s);
  return rest;
}

const pickerOf = (s: Typed): { changingType?: true } => (s.changingType ? { changingType: true } : {});

export const canUndoVertex = (s: SketchState) => s.kind === 'drawing' && s.mode === 'polyline';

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
      if (state.kind === 'idle' && state.mode === 'freehand') {
        return { kind: 'drawing', buildingType: state.buildingType, mode: 'freehand', points: [action.point] };
      }
      return state;
    case 'strokeMove':
      return state.kind === 'drawing' && state.mode === 'freehand' ? { ...state, points: [...state.points, action.point] } : state;
    case 'strokeEnd': {
      if (state.kind !== 'drawing' || state.mode !== 'freehand') return state;
      const simplified = simplifyStroke(state.points);
      if (simplified) {
        const snapped = rationalise(simplified);
        const snap: Snap | undefined = snapped.changed && snapped.kind !== 'none' ? { original: simplified, kind: snapped.kind } : undefined;
        return {
          kind: 'closed',
          buildingType: state.buildingType,
          mode: 'freehand',
          ring: snap ? snapped.ring : simplified,
          suggestions: defaultSuggestions(),
          confirmed: false,
          ...(snap ? { snap } : {}),
          ...pickerOf(state),
        };
      }
      return { kind: 'idle', buildingType: state.buildingType, mode: 'freehand', notice: STROKE_TOO_SMALL, ...pickerOf(state) };
    }
    case 'cancel':
      return state.kind === 'drawing' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode, ...pickerOf(state) } : state;
    case 'setStoreys':
      return state.kind === 'closed' && validStoreys(action.value)
        ? { ...state, suggestions: { ...state.suggestions, storeys: action.value, edited: { ...state.suggestions.edited, storeys: true } } }
        : state;
    case 'setFloorHeight':
      return state.kind === 'closed' && validFloorHeight(action.value)
        ? { ...state, suggestions: { ...state.suggestions, floorHeightM: action.value, edited: { ...state.suggestions.edited, floorHeightM: true } } }
        : state;
    case 'setTrim':
      return state.kind === 'closed' ? { ...state, suggestions: { ...state.suggestions, trim: action.trim } } : state;
    case 'confirm':
      return state.kind === 'closed' && !state.confirmed ? { ...state, confirmed: true } : state;
    case 'undoSnap': {
      if (state.kind !== 'closed' || !state.snap || state.pull) return state;
      const { snap, ...rest } = state;
      return { ...rest, ring: snap.original };
    }
    case 'selectEdge':
      if (!isEditable(state) || state.pull) return state;
      if (action.edge === null) return state.selectedEdge === undefined ? state : withoutSelection(state);
      return Number.isInteger(action.edge) && action.edge >= 0 && action.edge < state.ring.length ? { ...state, selectedEdge: action.edge } : state;
    case 'pullStart':
      if (!isEditable(state) || state.pull || !canPushPullEdge(state.ring, action.edge)) return state;
      return { ...state, selectedEdge: action.edge, pull: { edge: action.edge, startRing: state.ring, startPoint: action.point, offsetM: 0, clamped: 'none' } };
    case 'pullMove': {
      if (!isEditable(state) || !state.pull) return state;
      const { edge, startRing, startPoint } = state.pull;
      const moved = pushPullEdge(startRing, edge, signedOffsetAlongNormalM(startRing, edge, startPoint, action.point), action.parcel);
      const pull: EdgePull = moved ? { ...state.pull, offsetM: moved.offsetM, clamped: moved.clamped } : { ...state.pull, offsetM: 0, clamped: 'min-size' };
      return { ...state, ring: moved ? moved.ring : startRing, pull };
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
