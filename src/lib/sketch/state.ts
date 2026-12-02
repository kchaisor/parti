import type { Position } from '../geo';
import { findBuildingType } from './buildingTypes';
import { polygonAreaM2 } from './measure';
import { MIN_OUTLINE_AREA_M2, simplifyStroke } from './simplify';

export type DrawMode = 'polyline' | 'freehand';

export type SketchState =
  | { kind: 'none' }
  | { kind: 'needType' }
  | { kind: 'idle'; buildingType: string; mode: DrawMode; notice?: string }
  | { kind: 'drawing'; buildingType: string; mode: DrawMode; points: Position[] }
  | { kind: 'closed'; buildingType: string; mode: DrawMode; ring: Position[] };

export type SketchAction =
  | { type: 'parcelSelected' }
  | { type: 'parcelCleared' }
  | { type: 'chooseType'; id: string }
  | { type: 'setMode'; mode: DrawMode }
  | { type: 'addVertex'; point: Position }
  | { type: 'finish' }
  | { type: 'strokeStart'; point: Position }
  | { type: 'strokeMove'; point: Position }
  | { type: 'strokeEnd' }
  | { type: 'cancel' }
  | { type: 'redraw' };

export const initialSketch: SketchState = { kind: 'none' };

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
      return state;
    case 'setMode':
      return state.kind === 'idle' ? { kind: 'idle', buildingType: state.buildingType, mode: action.mode } : state;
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
        return { kind: 'closed', buildingType: state.buildingType, mode: 'polyline', ring: state.points };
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
      const ring = simplifyStroke(state.points);
      return ring
        ? { kind: 'closed', buildingType: state.buildingType, mode: 'freehand', ring }
        : { kind: 'idle', buildingType: state.buildingType, mode: 'freehand', notice: STROKE_TOO_SMALL };
    }
    case 'cancel':
      return state.kind === 'drawing' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode } : state;
    case 'redraw':
      return state.kind === 'closed' ? { kind: 'idle', buildingType: state.buildingType, mode: state.mode } : state;
  }
}
