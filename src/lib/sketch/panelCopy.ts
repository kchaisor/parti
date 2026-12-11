import type { Position } from '../geo';
import { isAlignedRectangle, type Measure } from './measure';
import type { StreetEdge, StreetEdgeMethod } from './streetEdge';
import type { SetbackFlag } from './rules';
import type { SnapKind } from './rationalise';
import { totalHeightM } from './mass';
import type { BoxMass, SketchState } from './state';

export const MEASURE_BASIS_COPY = 'Measured along the street edge';

export interface DimsView {
  alongLabel: string;
  depthLabel: string;
  alongM: number;
  depthM: number;
  note: string;
  edgeLengths: boolean;
}

export function dimsNote(method: StreetEdgeMethod | null, edgeLengths: boolean): string {
  if (edgeLengths) {
    switch (method) {
      case 'unshared-edge':
        return 'Measured along the street-facing edge.';
      case 'longest-edge':
        return "Measured along the parcel's longest edge.";
      case null:
        return 'Measured east–west and north–south.';
    }
  }
  switch (method) {
    case 'unshared-edge':
      return 'Overall extent measured along the street-facing edge, not edge lengths.';
    case 'longest-edge':
      return "Overall extents along the parcel's longest edge (no street edge found), not edge lengths.";
    case null:
      return 'Overall extents east–west and north–south (no parcel edge), not edge lengths.';
  }
}

export function dimsView(
  measure: Pick<Measure, 'widthM' | 'lengthM'>,
  frame: Pick<StreetEdge, 'method' | 'angleRad'> | null,
  ring: Position[] | null,
): DimsView {
  const edgeLengths = ring !== null && isAlignedRectangle(ring, frame?.angleRad ?? 0);
  return {
    alongLabel: 'Street extent',
    depthLabel: 'Depth extent',
    alongM: measure.widthM,
    depthM: measure.lengthM,
    note: dimsNote(frame?.method ?? null, edgeLengths),
    edgeLengths,
  };
}

export function flagSummary(flag: SetbackFlag, formatM: (m: number) => string): string {
  switch (flag.state) {
    case 'no-rule':
      return "No rule in Parti's table yet";
    case 'zone-unknown':
      return 'Zone not available yet';
    case 'outside':
      return 'Sketch is outside the parcel';
    case 'meets':
      return `Meets ${flag.rule.clause} figure of ${formatM(flag.rule.minBoundaryM)}`;
    case 'too-close':
      return `Too close to ${flag.rule.clause} figure of ${formatM(flag.rule.minBoundaryM)}`;
  }
}

export function pointsWord(n: number): string {
  return n === 1 ? '1 point' : `${n} points`;
}

export function outsideTail(trimOn: boolean): string {
  return trimOn
    ? 'Trim is on, so the mass is clipped to the parcel.'
    : 'Nothing is clipped. Turn on Trim to boundary to clip it.';
}

export function outsideMessage(args: {
  vertices: number;
  maxOutsideM: number;
  formatM: (m: number) => string;
  trimOn: boolean;
}): string {
  if (args.trimOn) {
    const where =
      args.vertices > 0
        ? `${pointsWord(args.vertices)} sit outside, furthest ${args.formatM(args.maxOutsideM)}.`
        : 'The outline crosses the boundary.';
    return `${where} ${outsideTail(true)}`;
  }
  const where =
    args.vertices > 0
      ? `: ${pointsWord(args.vertices)} outside, furthest ${args.formatM(args.maxOutsideM)} beyond the boundary`
      : ': an edge crosses the boundary';
  return `The sketch is not inside the parcel${where}. ${outsideTail(false)}`;
}

export function snapNote(kind: SnapKind): string {
  return kind === 'rectangle' ? 'Snapped to rectangle' : 'Squared up';
}

export const typeChosen = (state: SketchState) => state.kind !== 'none' && state.kind !== 'needType';
export const notesCollapsed = (state: SketchState, open: boolean) => typeChosen(state) && !open;

export const BOX_TILT_HINT = 'Tilt the map to sketch in 3D';
export const BOX_GROUND_HINT = 'Draw round the ground corners';
export const SKETCH3D_HINT = 'Sketch the building in perspective, in any number of strokes: uprights set the height, other lines can be ground or top edges. Right-drag to orbit between strokes.';
export const sketchStrokesNote = (n: number, built: boolean) =>
  `${n} ${n === 1 ? 'stroke' : 'strokes'} \u00B7 ${built ? 'Enter builds the mass, Backspace undoes a stroke' : 'add an upright stroke for the height'}`;
export const courtyardPrompt = (holes: number, widthM: number, lengthM: number) =>
  holes === 1
    ? `Courtyard drawn, ${widthM.toFixed(1)} \u00d7 ${lengthM.toFixed(1)} m. Cut it out of the block?`
    : `${holes} courtyards drawn. Cut them out of the block?`;
export const BOX_UPRIGHT_HINT = 'Now one upright stroke from a corner for the height';
export const BOX_STEP_1 = `Step 1 of 2 \u00B7 ${BOX_GROUND_HINT}`;
export const BOX_STEP_2 = `Step 2 of 2 \u00B7 ${BOX_UPRIGHT_HINT}`;
export const BOX_HEIGHT_NOTE = 'Height read from your upright stroke';

export function boxHeightStillDrawn(box: Pick<BoxMass, 'heightM'>, storeys: number, floorHeightM: number): boolean {
  return Math.abs(storeys * floorHeightM - box.heightM) <= 0.05 * storeys + 1e-9;
}

export const confirmVisible = (state: SketchState): boolean => state.kind === 'closed' && !state.confirmed && !state.box?.pending;

export const formatConfirmBuilds = (storeys: number, floorHeightM: number): string =>
  `Confirm builds a ${totalHeightM(storeys, floorHeightM).toFixed(1)} m box (${storeys} \u00d7 ${floorHeightM.toFixed(1)} m).`;

export const showConfirmBuilds = (state: Extract<SketchState, { kind: 'closed' }>): boolean => !state.confirmed && !state.box && state.notice !== undefined;
