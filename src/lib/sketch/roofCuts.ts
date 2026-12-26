import type { Position } from '../geo';
import { insideRing, signedAreaM } from './clip';
import { pointSegmentDistance } from './measure';
import { localProjector, type Metres } from './projection';
import { below, clipTo, convexPieces, planeThrough, type RoofPoint, type RoofShape } from './roofs';

const ON_EDGE_M = 0.01;
const MIN_PIECE_M2 = 0.01;
const ccw = (ring: Metres[]) => (signedAreaM(ring) < 0 ? [...ring].reverse() : ring);

/** The parts of a room that stand in this block. Corridors can run on into the next one. */
export function partsIn(room: Position[], block: Position[]): Position[][] {
  const { project, unproject } = localProjector(block[0]);
  const [r, b] = [room, block].map((ring) => ccw(ring.map(project)));
  const mid: Metres = [0, 1].map((k) => r.reduce((sum, p) => sum + p[k], 0) / r.length) as Metres;
  if (r.every((p) => insideRing([p[0] + (mid[0] - p[0]) * 0.01, p[1] + (mid[1] - p[1]) * 0.01], b))) return [room];
  return convexPieces(b)
    .flatMap((piece) => clipTo(convexPieces(r), piece))
    .filter((p) => Math.abs(signedAreaM(p)) > MIN_PIECE_M2)
    .map((p) => p.map(unproject));
}

/** What shows of a stair or lift that reaches `topM` above the top floor: its lid and the walls down to the roof. Each wall is its two corners on the roof, then the two above them. */
export function comingThrough(roof: RoofShape, core: Position[], topM: number): { lids: RoofPoint[][]; walls: RoofPoint[][] } {
  const { project, unproject } = localProjector(core[0]);
  const ring = ccw(core.map(project));
  const onCore = (p: Metres) => ring.some((a, i) => pointSegmentDistance(p, [a, ring[(i + 1) % ring.length]]) < ON_EDGE_M);
  const seen = roof.faces.flatMap((face) => {
    const flat = face.map((p) => project(p.at));
    // Three corners well apart, so the slope is worked out from a sound triangle.
    const area = (i: number) => Math.abs(signedAreaM([flat[0], flat[i], flat[i + 1]]));
    const k = Array.from({ length: flat.length - 2 }, (_, i) => i + 1).reduce((a, b) => (area(b) > area(a) ? b : a));
    const [a, b, c] = planeThrough([flat[0], flat[k], flat[k + 1]], [face[0].up, face[k].up, face[k + 1].up]);
    return clipTo([ring], flat).flatMap((part) => {
      const shown = below(part, [a, b, c - topM]);
      if (!shown.length) return [];
      const up = (p: Metres) => Math.max(0, a * p[0] + b * p[1] + c);
      const point = (p: Metres, at: number): RoofPoint => ({ at: unproject(p), up: at });
      const walls = shown.flatMap((p, i) => {
        const q = shown[(i + 1) % shown.length];
        if (!onCore([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2])) return [];
        return [[point(p, up(p)), point(q, up(q)), point(q, topM), point(p, topM)]];
      });
      return [{ lid: shown.map((p) => point(p, topM)), walls }];
    });
  });
  return { lids: seen.map((s) => s.lid), walls: seen.flatMap((s) => s.walls) };
}
