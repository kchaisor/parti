import type { StreetEdgeMethod } from './streetEdge';
import type { SetbackFlag } from './rules';
import type { SnapKind } from './rationalise';

export function dimsNote(method: StreetEdgeMethod | null): string {
  switch (method) {
    case 'unshared-edge':
      return 'Width runs along the street-facing edge (the longest parcel edge with no loaded neighbour). Not survey-grade.';
    case 'longest-edge':
      return "Width runs along the parcel's longest edge (no unshared edge found). Not survey-grade.";
    case null:
      return 'Width is east–west and length north–south (no parcel edge available). Not survey-grade.';
  }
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
  return kind === 'rectangle' ? 'Snapped to rectangle' : 'Squared up corners and straightened edges';
}
