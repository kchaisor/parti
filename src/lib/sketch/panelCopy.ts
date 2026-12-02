import type { StreetEdgeMethod } from './streetEdge';
import type { SetbackFlag } from './rules';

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

export function outsideTail(trimOn: boolean): string {
  return trimOn ? 'Trim to boundary is on, so the footprint and mass are clipped to the parcel.' : 'Nothing is clipped. Turn on Trim to boundary to clip it.';
}
