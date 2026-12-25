import { describe, expect, it } from 'vitest';
import { signedAreaM } from './clip';
import { readFormSketch } from './formSketch';
import type { Metres } from './projection';
import { rng } from './testShapes';
import { viewCamera, type Point3 } from './viewCamera';

const size = { width: 1180, height: 820 };
const FOV = 36.87;

/** A map-like camera, worked out independently of viewCamera. */
function lens(pitchDeg: number, bearingDeg: number, distance: number, { width, height } = size) {
  const focal = height / 2 / Math.tan((FOV * Math.PI) / 360);
  const t = (pitchDeg * Math.PI) / 180;
  const b = (bearingDeg * Math.PI) / 180;
  return ([X, Y, Z]: Point3) => {
    const x = X * Math.cos(b) - Y * Math.sin(b);
    const y = X * Math.sin(b) + Y * Math.cos(b);
    const depth = distance + y * Math.sin(t) - Z * Math.cos(t);
    return { x: width / 2 + (focal * x) / depth, y: height / 2 - (focal * (y * Math.cos(t) + Z * Math.sin(t))) / depth };
  };
}

const GROUND: Metres[] = [
  [-20, -20],
  [20, -20],
  [20, 20],
  [-20, 20],
];

function setup(bearing: number, seed: number) {
  const shot = lens(58, bearing, 110);
  const cam = viewCamera(GROUND, GROUND.map((g) => shot([...g, 0])), size, FOV);
  if (!cam) throw new Error('no camera');
  const random = rng(seed);
  /** A shaky line that misses its ends by a few pixels. */
  const line = (a: Point3, b: Point3) => {
    const miss = () => (random() - 0.5) * 6;
    const [p, q] = [shot(a), shot(b)];
    const [p2, q2] = [{ x: p.x + miss(), y: p.y + miss() }, { x: q.x + miss(), y: q.y + miss() }];
    const n = Math.max(3, Math.round(Math.hypot(q.x - p.x, q.y - p.y) / 5));
    return Array.from({ length: n + 1 }, (_, i) => ({ x: p2.x + ((q2.x - p2.x) * i) / n + Math.sin(i / 3), y: p2.y + ((q2.y - p2.y) * i) / n + Math.cos(i / 3) }));
  };
  return { shot, cam, line };
}

const L: Metres[] = [
  [-12, -12],
  [12, -12],
  [12, -3],
  [-3, -3],
  [-3, 12],
  [-12, 12],
];
const BOX = [L[0], L[1], [12, 6], [-12, 6]] as Metres[];
const H = 9;

const polygonArea = (r: Metres[]) => Math.abs(signedAreaM(r));
const roofOf = (ring: Metres[], line: ReturnType<typeof setup>['line']) => ring.map((p, i) => line([...p, H], [...ring[(i + 1) % ring.length], H]));

function expectRing(ring: Metres[] | undefined, want: Metres[], within = 2) {
  expect(ring).toHaveLength(want.length);
  for (const w of want) expect(Math.min(...ring!.map((p) => Math.hypot(p[0] - w[0], p[1] - w[1])))).toBeLessThan(within);
}

describe('viewCamera', () => {
  it('places points in the air where the map camera would, and finds them again', () => {
    const { shot, cam } = setup(35, 1);
    for (const p of [[8, -5, 12], [-15, 9, 3], [0, 0, 30]] as Point3[]) {
      const px = shot(p);
      expect(cam.project(p).x).toBeCloseTo(px.x, 3);
      expect(cam.project(p).y).toBeCloseTo(px.y, 3);
      const back = cam.atHeight(px, p[2])!;
      expect(back[0]).toBeCloseTo(p[0], 4);
      expect(back[1]).toBeCloseTo(p[1], 4);
    }
  });
});

describe('readFormSketch', () => {
  it('reads an L drawn as roof, front uprights and front walls', () => {
    const { cam, line } = setup(20, 2);
    const strokes = [...roofOf(L, line), line([...L[0], 0], [...L[1], 0]), ...[L[5], L[0], L[1]].map((p) => line([...p, 0], [...p, H]))];
    const read = readFormSketch(strokes, cam);
    expectRing(read?.footprint, L);
    expect(Math.abs(read!.heightM! - H)).toBeLessThan(1.2);
    expect(Math.abs(polygonArea(read!.footprint) / polygonArea(L) - 1)).toBeLessThan(0.05);
  });

  it('reads an L with every hidden line drawn too', () => {
    const { cam, line } = setup(-25, 3);
    const strokes = [...roofOf(L, line), ...L.map((p, i) => line([...p, 0], [...L[(i + 1) % 6], 0])), ...L.map((p) => line([...p, 0], [...p, H]))];
    const read = readFormSketch(strokes, cam);
    expectRing(read?.footprint, L);
    expect(Math.abs(read!.heightM! - H)).toBeLessThan(1.2);
  });

  it('reads a box from its roof and two uprights', () => {
    const { cam, line } = setup(30, 4);
    const read = readFormSketch([...roofOf(BOX, line), ...[BOX[0], BOX[1]].map((p) => line([...p, 0], [...p, H]))], cam);
    expectRing(read?.footprint, BOX);
    expect(Math.abs(read!.heightM! - H)).toBeLessThan(1.5);
  });

  it('reads an L whose roof is one stroke', () => {
    const { cam, line } = setup(20, 7);
    const read = readFormSketch([roofOf(L, line).flat(), ...[L[5], L[0], L[1]].map((p) => line([...p, 0], [...p, H]))], cam);
    expectRing(read?.footprint, L, 2.2);
    expect(Math.abs(read!.heightM! - H)).toBeLessThan(1.5);
  });

  it('reads a lone loop as flat, with no height made up', () => {
    const { cam, line } = setup(10, 5);
    const read = readFormSketch(L.map((p, i) => line([...p, 0], [...L[(i + 1) % 6], 0])), cam);
    expectRing(read?.footprint, L);
    expect(read!.heightM).toBeNull();
  });

  it('gives no building for lines that do not enclose anything', () => {
    const { cam, line } = setup(0, 6);
    expect(readFormSketch([line([-10, 0, 0], [10, 0, 0]), line([0, -9, 0], [2, 9, 0])], cam)).toBeNull();
    expect(readFormSketch([], cam)).toBeNull();
  });

  it('makes a wavy hand-drawn box a true rectangle', () => {
    // Traced from Kelvin's screenshot of 25 Dec 2026, in pixels from the middle of the view. It used to get five walls.
    const traced = [
      '-469,-576 -472,-563 -472,-515 -468,-495 -461,-482 -450,-473 -429,-454 -402,-440 -372,-438 -328,-428 -298,-412 -274,-388',
      '-274,-388 -278,-412 -279,-434 -276,-471 -270,-493 -264,-524',
      '-272,-515 -298,-515 -320,-525 -337,-535 -376,-546 -416,-554 -455,-563 -462,-571 -458,-589 -431,-608 -392,-630 -369,-648 -353,-648 -328,-639 -296,-628 -254,-621 -168,-621 -124,-616 -87,-618 -120,-599 -161,-576 -209,-547 -239,-524 -263,-520',
      '-272,-515 -270,-493 -271,-449 -272,-390',
      '-79,-619 -75,-606 -76,-586 -80,-567 -81,-541 -87,-508 -89,-480 -94,-468 -139,-443 -154,-430 -183,-414 -228,-397 -266,-381 -272,-393',
    ];
    const view = { width: 2544, height: 2355 };
    const shot = lens(50, 0, 130, view);
    const cam = viewCamera(GROUND, GROUND.map((g) => shot([...g, 0])), view, FOV)!;
    const strokes = traced.map((s) => {
      const pts = s.split(' ').map((p) => p.split(',').map(Number));
      return pts.slice(1).flatMap(([x, y], i) => {
        const [fromX, fromY] = pts[i];
        const n = Math.max(1, Math.round(Math.hypot(x - fromX, y - fromY) / 4));
        return Array.from({ length: n }, (_, k) => ({ x: view.width / 2 + fromX + ((x - fromX) * k) / n, y: view.height / 2 + fromY + ((y - fromY) * k) / n }));
      });
    });
    const read = readFormSketch(strokes, cam);
    expect(read?.loose).toHaveLength(5);
    expect(read!.footprint).toHaveLength(4);
    const [a, b, c, d] = read!.footprint;
    expect(Math.hypot(a[0] - c[0], a[1] - c[1])).toBeCloseTo(Math.hypot(b[0] - d[0], b[1] - d[1]), 6);
    expect(Math.hypot(a[0] + c[0] - b[0] - d[0], a[1] + c[1] - b[1] - d[1])).toBeCloseTo(0, 6);
  });
});
