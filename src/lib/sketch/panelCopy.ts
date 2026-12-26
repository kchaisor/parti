import type { Position } from '../geo';
import { isAlignedRectangle, type Measure } from './measure';
import type { StreetEdge, StreetEdgeMethod } from './streetEdge';
import type { Snap } from './state';
import type { SketchState } from './state';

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
      case 'road':
      case 'unshared-edge':
        return 'Measured along the street-facing edge.';
      case 'longest-edge':
        return "Measured along the parcel's longest edge.";
      case null:
        return 'Measured east–west and north–south.';
    }
  }
  switch (method) {
    case 'road':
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
    alongLabel: 'Along street',
    depthLabel: 'Depth from street',
    alongM: measure.widthM,
    depthM: measure.lengthM,
    note: dimsNote(frame?.method ?? null, edgeLengths),
    edgeLengths,
  };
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

export function snapNote({ kind, lined }: Pick<Snap, 'kind' | 'lined'>): string {
  if (kind === 'turned') return 'Lined up with the site';
  return `${kind === 'rectangle' ? 'Snapped to rectangle' : 'Squared up'}${lined ? ', in line with the site' : ''}`;
}

export const buildingName = (index: number) => `Building ${index + 1}`;
export const blockName = (index: number) => `Block ${String.fromCharCode(65 + (index % 26))}`;

/** '3', or '2–5' when the blocks differ. */
export function storeyRange(storeys: number[]): string {
  const [low, high] = [Math.min(...storeys), Math.max(...storeys)];
  return low === high ? `${low}` : `${low}–${high}`;
}

export const typeChosen = (state: SketchState) => state.kind !== 'none' && state.kind !== 'needType';
export const notesCollapsed = (state: SketchState, open: boolean) => typeChosen(state) && !open;
