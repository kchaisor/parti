import { describe, expect, it } from 'vitest';
import type { PolygonGeometry, Position } from '../geo';
import { hasRoom } from './placing';
import { localProjector, type Metres } from './projection';
import { alignToSite } from './siteAlign';
import { initialSketch, sketchReducer, type SketchAction, type SketchState } from './state';
import { ORIGIN, ringAt } from './testGeo';
import { rotate } from './testShapes';

const { project } = localProjector(ORIGIN);
const lotOf = (corners: Metres[]): PolygonGeometry => ({ type: 'Polygon', coordinates: [ringAt([...corners, corners[0]])] });

/** Off the nearest quarter turn from `deg`, for the wall from corner i. */
const offBy = (ring: Position[], deg: number, i = 0) => {
  const [a, b] = [project(ring[i]), project(ring[(i + 1) % ring.length])];
  const d = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI - deg;
  return Math.abs((((d + 45) % 90) + 90) % 90 - 45);
};
const sides = (ring: Position[]) => ring.map((p, i) => Math.hypot(...project(ring[(i + 1) % ring.length]).map((v, k) => v - project(p)[k])));

const LOT: Metres[] = [[-20, -30], [20, -30], [20, 30], [-20, 30]];
const BOX: Metres[] = [[-8, -5], [8, -5], [8, 5], [-8, 5]];
const L: Metres[] = [[-12, -12], [12, -12], [12, -3], [-3, -3], [-3, 12], [-12, 12]];

describe('alignToSite', () => {
  it('turns a box or an L to the site, whatever way the site faces, without changing its size', () => {
    for (const shape of [BOX, L]) {
      for (const facing of [0, 17, 45, 100]) {
        for (const off of [-20, -4, 3, 15]) {
          const drawn = ringAt(rotate(shape, facing + off));
          const lined = alignToSite(drawn, lotOf(rotate(LOT, facing)))!;
          shape.forEach((_, i) => expect(offBy(lined, facing, i)).toBeLessThan(0.02));
          sides(lined).forEach((m, i) => expect(m).toBeCloseTo(sides(drawn)[i], 2));
        }
      }
    }
  });

  it("lines up both of Kelvin's buildings from 26 Dec 2026", () => {
    // Traced from the screenshot, in pixels. The lot has a small step on its left side.
    const m = (pts: Metres[]): Metres[] => pts.map(([x, y]) => [(x - 570) * 0.0837, (550 - y) * 0.0837]);
    const lot = m([[355, 199], [797, 214], [773, 913], [363, 895], [370, 757], [337, 756]]);
    const long = m([[437, 308], [772, 330], [741, 805], [552, 793], [574, 457], [428, 447]]);
    const small = m([[428, 481], [520, 490], [493, 770], [401, 762]]);
    const side = (Math.atan2(lot[2][1] - lot[1][1], lot[2][0] - lot[1][0]) * 180) / Math.PI;
    const [a, b] = [long, small].map((r) => alignToSite(ringAt(r), lotOf(lot))!);
    expect(offBy(a, side, 1)).toBeLessThan(0.05);
    expect(offBy(b, side, 1)).toBeLessThan(0.6);
  });

  it('keeps a building that was clearly drawn at an angle, or is already in line', () => {
    expect(alignToSite(ringAt(rotate(BOX, 40)), lotOf(LOT))).toBeNull();
    expect(alignToSite(ringAt(BOX), lotOf(LOT))).toBeNull();
  });

  it('follows the nearest boundary direction on a lot with an angled side, but not a small corner splay', () => {
    const angled = lotOf([[-20, -30], [30, -30], [10, 40], [-20, 40]]);
    const side = (Math.atan2(70, -20) * 180) / Math.PI;
    expect(offBy(alignToSite(ringAt(rotate(BOX, 13)), angled)!, side)).toBeLessThan(0.02);
    expect(offBy(alignToSite(ringAt(rotate(BOX, 4)), angled)!, 0)).toBeLessThan(0.02);
    const splayed = lotOf([[-20, -30], [17, -30], [20, -28], [20, 30], [-20, 30]]);
    expect(offBy(alignToSite(ringAt(rotate(BOX, 22)), splayed)!, 0)).toBeLessThan(0.02);
  });

  it('stays inside the lot and off the next building when it was drawn there', () => {
    const drawn = ringAt(rotate(BOX, 12).map(([x, y]) => [x + 11.1, y + 20]));
    const next = ringAt([[-20, 5], [20, 5], [20, 13.2], [-20, 13.2]]);
    expect(hasRoom(drawn, lotOf(LOT), [next])).toBe(true);
    expect(hasRoom(alignToSite(drawn, lotOf(LOT), [next])!, lotOf(LOT), [next])).toBe(true);
  });
});

describe('drawing by hand', () => {
  const draw = (corners: Metres[], { curved = false, rigid = true } = {}): Extract<SketchState, { kind: 'closed' }> => {
    const ring = ringAt(corners);
    const actions: SketchAction[] = [
      { type: 'parcelSelected' }, { type: 'chooseType', id: 'multi-storey-apartment' }, { type: 'setMode', mode: 'freehand' },
      { type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved, rigid: rigid ? ring : null }, parcel: lotOf(LOT) },
    ];
    const s = actions.reduce(sketchReducer, initialSketch);
    if (s.kind !== 'closed') throw new Error(s.kind);
    return s;
  };

  it('lines the building up, says so, and Undo snap gives back the drawing', () => {
    const s = draw(rotate(BOX, 7));
    expect(offBy(s.ring, 0)).toBeLessThan(0.02);
    expect(s.snap).toMatchObject({ kind: 'rectangle', lined: true });
    const undone = sketchReducer(s, { type: 'undoSnap' });
    expect(undone.kind === 'closed' && undone.ring).toEqual(ringAt(rotate(BOX, 7)));
  });

  it('turns a shape with an angled wall by its other walls, and leaves a curve alone', () => {
    const cut: Metres[] = [[-14, -8], [12, -8], [3, 8], [-14, 8]];
    const s = draw(rotate(cut, 6), { rigid: false });
    expect(offBy(s.ring, 0)).toBeLessThan(2);
    expect(s.snap?.lined).toBe(true);
    const round = Array.from({ length: 16 }, (_, i): Metres => [9 * Math.cos((i * Math.PI) / 8 + 0.1), 6 * Math.sin((i * Math.PI) / 8 + 0.1)]);
    expect(draw(round, { curved: true, rigid: false }).ring).toEqual(ringAt(round));
  });
});
