import type { PolygonGeometry, Position } from '../geo';
import { signedAreaM } from './clip';
import { localProjector, type Metres } from './projection';

/** A flat-topped piece of building, standing between two heights. */
export interface Solid {
  ring: Position[];
  base: number;
  height: number;
  colour: string;
}
export interface Face {
  points: [number, number][];
  colour: string;
  /** 1 for a roof, less for a wall turned from the light. */
  light: number;
}
export interface Axo {
  lot: [number, number][][];
  faces: Face[];
}
export type Box = [number, number, number, number];

const TILT = (38 * Math.PI) / 180;
/** Seen from beside the street front, so the front and one side both show. */
const ASIDE_DEG = 30;
const LIGHT = { top: 1, left: 0.78, right: 0.9 };

/** Draws solids from above at a fixed angle, in metres, y down. `frontDeg` is the way the street front faces, from north. */
export function axoOf(solids: Solid[], lot: PolygonGeometry, frontDeg: number | null): Axo {
  const outers = (lot.type === 'Polygon' ? [lot.coordinates[0]] : (lot.coordinates as number[][][][]).map((p) => p[0])) as Position[][];
  const { project } = localProjector(outers[0][0]);
  const look = (((frontDeg ?? 180) + 180 + ASIDE_DEG) * Math.PI) / 180;
  const ahead: Metres = [Math.sin(look), Math.cos(look)];
  const turn = ([x, y]: Metres): Metres => [x * ahead[1] - y * ahead[0], x * ahead[0] + y * ahead[1]];
  const onPage = ([across, away]: Metres, z: number): [number, number] => [across, -away * Math.sin(TILT) - z * Math.cos(TILT)];

  const floors = new Map<number, { walls: (Face & { away: number })[]; tops: Face[] }>();
  for (const s of solids) {
    const open = s.ring.map((p) => turn(project(p)));
    const ring = signedAreaM(open) < 0 ? open.reverse() : open;
    const level = Math.round(s.base * 100);
    const floor = floors.get(level) ?? { walls: [], tops: [] };
    floors.set(level, floor);
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      // Counter-clockwise, so a wall that runs to the right faces the viewer.
      if (b[0] - a[0] <= 1e-6) return;
      floor.walls.push({ points: [onPage(a, s.base), onPage(b, s.base), onPage(b, s.height), onPage(a, s.height)], colour: s.colour, light: b[1] > a[1] ? LIGHT.right : LIGHT.left, away: (a[1] + b[1]) / 2 });
    });
    floor.tops.push({ points: ring.map((p) => onPage(p, s.height)), colour: s.colour, light: LIGHT.top });
  }
  // Seen from above, nothing lower hides anything higher, and nothing on a floor hides that floor's roofs.
  const faces = [...floors].sort(([a], [b]) => a - b).flatMap(([, f]) => [...f.walls.sort((a, b) => b.away - a.away).map(({ away: _away, ...face }) => face), ...f.tops]);
  return { lot: outers.map((ring) => ring.map((p) => onPage(turn(project(p)), 0))), faces };
}

/** The box around several drawings, so they can share one scale. */
export function boxOf(drawings: Axo[]): Box {
  const all = drawings.flatMap((d) => [...d.lot.flat(), ...d.faces.flatMap((f) => f.points)]);
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const least = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity);
  const most = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
  return [least(xs), least(ys), most(xs), most(ys)];
}
