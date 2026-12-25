import type { Metres } from './projection';

interface Px {
  x: number;
  y: number;
}

export type Point3 = [number, number, number];

/** The map's camera in local metres: x east, y north, z up from the ground. */
export interface ViewCamera {
  project(p: Point3): Px;
  /** The point at this height that is drawn at this pixel, or null above the horizon. */
  atHeight(px: Px, height: number): Metres | null;
  centre: Point3;
}

type Mat3 = [number, number, number, number, number, number, number, number, number];

function solve(rows: number[][]): number[] | null {
  const n = rows.length;
  const m = rows.map((r) => [...r]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    if (Math.abs(m[pivot][c]) < 1e-12) return null;
    [m[c], m[pivot]] = [m[pivot], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = m[r][c] / m[c][c];
      for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j];
    }
  }
  return m.map((r, i) => r[n] / r[i]);
}

function invert(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det) as Mat3;
}

/**
 * Works the camera out from where four ground points land on screen, so it only needs the map's public API.
 * `size` is the map in pixels and `fovDeg` its vertical field of view.
 */
export function viewCamera(ground: Metres[], screen: Px[], size: { width: number; height: number }, fovDeg: number): ViewCamera | null {
  const focal = size.height / 2 / Math.tan((fovDeg * Math.PI) / 360);
  const norm = screen.map((p) => ({ x: (p.x - size.width / 2) / focal, y: (p.y - size.height / 2) / focal }));
  // Metres to tens of metres, to keep the solve well scaled.
  const S = 10;
  const rows = ground.flatMap(([gx, gy], i) => {
    const [X, Y, { x, y }] = [gx / S, gy / S, norm[i]];
    return [
      [X, Y, 1, 0, 0, 0, -x * X, -x * Y, x],
      [0, 0, 0, X, Y, 1, -y * X, -y * Y, y],
    ];
  });
  const h = solve(rows);
  if (!h) return null;
  // Columns of the ground homography are the first two rotation axes and the translation, up to one scale.
  const c1: Point3 = [h[0] / S, h[3] / S, h[6] / S];
  const c2: Point3 = [h[1] / S, h[4] / S, h[7] / S];
  const scale = 1 / Math.sqrt(Math.hypot(...c1) * Math.hypot(...c2));
  if (!Number.isFinite(scale)) return null;
  const r1 = c1.map((v) => v * scale) as Point3;
  const r2 = c2.map((v) => v * scale) as Point3;
  const t: Point3 = [h[2] * scale, h[5] * scale, scale];
  const r3: Point3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const centre: Point3 = [-dot(r1, t), -dot(r2, t), -dot(r3, t)];
  if (!(centre[2] > 0)) return null;

  const toPx = (x: number, y: number): Px => ({ x: x * focal + size.width / 2, y: y * focal + size.height / 2 });
  const planes = new Map<number, Mat3 | null>();
  const plane = (z: number) => {
    let inv = planes.get(z);
    if (inv === undefined) {
      inv = invert([r1[0], r2[0], r3[0] * z + t[0], r1[1], r2[1], r3[1] * z + t[1], r1[2], r2[2], r3[2] * z + t[2]]);
      planes.set(z, inv);
    }
    return inv;
  };
  return {
    centre,
    project: ([x, y, z]) => {
      const w = r1[2] * x + r2[2] * y + r3[2] * z + t[2];
      return toPx((r1[0] * x + r2[0] * y + r3[0] * z + t[0]) / w, (r1[1] * x + r2[1] * y + r3[1] * z + t[1]) / w);
    },
    atHeight: (px, z) => {
      const m = z < centre[2] ? plane(z) : null;
      if (!m) return null;
      const [u, v] = [(px.x - size.width / 2) / focal, (px.y - size.height / 2) / focal];
      const w = m[6] * u + m[7] * v + m[8];
      return w > 0 ? [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w] : null;
    },
  };
}
