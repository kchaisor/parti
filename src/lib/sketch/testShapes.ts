import type { Metres } from './projection';

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rotate(pts: Metres[], deg: number, about: Metres = [0, 0]): Metres[] {
  const r = (deg * Math.PI) / 180;
  return pts.map(([x, y]) => [about[0] + (x - about[0]) * Math.cos(r) - (y - about[1]) * Math.sin(r), about[1] + (x - about[0]) * Math.sin(r) + (y - about[1]) * Math.cos(r)]);
}

export function jitter(pts: Metres[], rand: () => number, m: number): Metres[] {
  return pts.map(([x, y]) => [x + (rand() - 0.5) * 2 * m, y + (rand() - 0.5) * 2 * m]);
}
