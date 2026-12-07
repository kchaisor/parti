import type { Position } from '../geo';
import type { BoxView, ScreenPx } from './boxSketch';
import { localProjector, type Metres } from './projection';
import { ORIGIN } from './testGeo';

const FOCAL = 2000;
const SCREEN = { w: 1600, h: 1000 };
const RAD = Math.PI / 180;

export interface Scene {
  view: BoxView;
  world: (m: Metres) => Position;
  groundAt: (s: ScreenPx) => Position | null;
  screenOf: (m: Metres, heightM?: number) => ScreenPx;
  lookAtM: Metres;
}

export function scene(opts: { camera?: Position; altitudeM?: number; pitchDeg?: number; bearingDeg?: number }): Scene {
  const cg = opts.camera ?? ORIGIN;
  const A = opts.altitudeM ?? 100;
  const pitchDeg = opts.pitchDeg ?? 55;
  const th = pitchDeg * RAD;
  const b = (opts.bearingDeg ?? 0) * RAD;
  const f: Metres = [Math.sin(b), Math.cos(b)];
  const right: Metres = [f[1], -f[0]];
  const fwd = [Math.sin(th) * f[0], Math.sin(th) * f[1], -Math.cos(th)];
  const up = [Math.cos(th) * f[0], Math.cos(th) * f[1], Math.sin(th)];
  const { project, unproject } = localProjector(cg);
  const screenOf = ([x, y]: Metres, h = 0): ScreenPx => {
    const v = [x, y, h - A];
    const zc = v[0] * fwd[0] + v[1] * fwd[1] + v[2] * fwd[2];
    const xc = v[0] * right[0] + v[1] * right[1];
    const yc = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
    return { x: SCREEN.w / 2 + (FOCAL * xc) / zc, y: SCREEN.h / 2 - (FOCAL * yc) / zc };
  };
  const groundAt = (s: ScreenPx): Position | null => {
    const a = (s.x - SCREEN.w / 2) / FOCAL;
    const c = -(s.y - SCREEN.h / 2) / FOCAL;
    const dir = [fwd[0] + a * right[0] + c * up[0], fwd[1] + a * right[1] + c * up[1], fwd[2] + c * up[2]];
    if (dir[2] >= 0) return null;
    const t = A / -dir[2];
    return unproject([dir[0] * t, dir[1] * t]);
  };
  const view: BoxView = { camera: { ground: cg, altitudeM: A }, project: (p) => screenOf(project(p)), pitchDeg };
  return { view, world: unproject, groundAt, screenOf: (m, h) => screenOf(m, h), lookAtM: [f[0] * A * Math.tan(th), f[1] * A * Math.tan(th)] };
}

