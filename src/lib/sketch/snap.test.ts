import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from './buildingTypes';
import { footprintOf } from './clip';
import { polygonAreaM2, measureSketch } from './measure';
import { ringSelfIntersects, rationalise } from './rationalise';
import { jitter, rng, rotate } from './testShapes';
import { initialSketch, sketchReducer, type SketchAction, type SketchState } from './state';
import { MAX_AREA_CHANGE_FRACTION } from './tolerances';
import { ORIGIN, at, parcelRect, ringAt } from './testGeo';
import { localProjector, type Metres } from './projection';

const TYPE = BUILDING_TYPES[0].id;
const run = (actions: SketchAction[], from: SketchState = initialSketch) => actions.reduce(sketchReducer, from);
const { project } = localProjector(ORIGIN);

function stroke(corners: Metres[], step = 0.5): Metres[] {
  const out: Metres[] = [];
  for (let i = 0; i < corners.length; i++) {
    const [x0, y0] = corners[i];
    const [x1, y1] = corners[(i + 1) % corners.length];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let k = 0; k < n; k++) out.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
  }
  out.push(corners[0]);
  return out;
}

const freehand = (corners: Metres[]) =>
  run([
    { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'setMode', mode: 'freehand' },
    ...ringAt(stroke(corners)).map((point, i): SketchAction => ({ type: i === 0 ? 'strokeStart' : 'strokeMove', point })),
    { type: 'strokeEnd' },
  ]);

const closedOf = (s: SketchState) => {
  if (s.kind !== 'closed') throw new Error(`expected closed, got ${s.kind}`);
  return s;
};

const polyline = (corners: Metres[]) =>
  run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, ...ringAt(corners).map((point): SketchAction => ({ type: 'addVertex', point })), { type: 'finish' }]);

const crookedRect: Metres[] = [[0.4, -0.3], [20.3, 0.5], [19.8, 12.4], [-0.3, 11.6]];
const polylineRect: Metres[] = [[0, 0], [20.4, 0.3], [20, 12], [0.2, 12.3]];

describe('snap in the reducer', () => {
  it('a crooked freehand rectangle closes with a rectangle snap that keeps the simplified ring', () => {
    const s = closedOf(freehand(crookedRect));
    expect(s.snap?.kind).toBe('rectangle');
    expect(s.ring).toHaveLength(4);
    expect(s.snap!.original).toHaveLength(4);
    expect(s.snap!.original).not.toEqual(s.ring);
  });

  it('a freehand L is squared with six vertices', () => {
    const s = closedOf(freehand(jitter([[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]], rng(4), 0.25)));
    expect(s.snap?.kind).toBe('squared');
    expect(s.ring).toHaveLength(6);
  });

  it('a freehand triangle is unchanged and has no snap key', () => {
    const s = closedOf(freehand([[0, 0], [24, 3], [9, 17]]));
    expect(s.snap).toBeUndefined();
    expect('snap' in s).toBe(false);
  });

  it('undoSnap restores the original ring exactly, drops the snap, and a second undoSnap does nothing', () => {
    const snapped = closedOf(freehand(crookedRect));
    const undone = sketchReducer(snapped, { type: 'undoSnap' });
    expect(closedOf(undone).ring).toBe(snapped.snap!.original);
    expect('snap' in undone).toBe(false);
    expect(sketchReducer(undone, { type: 'undoSnap' })).toBe(undone);
  });

  it('undoSnap keeps suggestions, confirmed and changingType', () => {
    let s: SketchState = closedOf(freehand(crookedRect));
    s = run([{ type: 'setStoreys', value: 7 }, { type: 'setTrim', trim: true }, { type: 'confirm' }, { type: 'openTypePicker' }], s);
    const undone = closedOf(sketchReducer(s, { type: 'undoSnap' }));
    expect(undone.suggestions).toEqual(closedOf(s).suggestions);
    expect(undone.confirmed).toBe(true);
    expect(undone.changingType).toBe(true);
  });

  it('setStoreys, setFloorHeight, setTrim, confirm and the type picker keep the snap', () => {
    const s0 = closedOf(freehand(crookedRect));
    const s1 = run([{ type: 'setStoreys', value: 9 }, { type: 'setFloorHeight', value: 3.3 }, { type: 'setTrim', trim: true }, { type: 'confirm' }, { type: 'openTypePicker' }, { type: 'chooseType', id: TYPE }], s0);
    expect(closedOf(s1).snap).toBe(s0.snap);
    expect(closedOf(s1).ring).toBe(s0.ring);
  });

  it('redraw, cancel, parcel change and clear drop the snap with the ring', () => {
    const s = freehand(crookedRect);
    expect(sketchReducer(s, { type: 'redraw' })).toMatchObject({ kind: 'idle', mode: 'freehand' });
    expect('snap' in sketchReducer(s, { type: 'redraw' })).toBe(false);
    expect(sketchReducer(s, { type: 'parcelSelected' })).toEqual({ kind: 'needType' });
    expect(sketchReducer(s, { type: 'parcelCleared' })).toEqual({ kind: 'none' });
    expect(sketchReducer(s, { type: 'cancel' })).toBe(s);
  });

  it('a polyline that is nearly a rectangle closes as a true one, and undo gives back the placed corners', () => {
    const s = closedOf(polyline(polylineRect));
    expect(s.mode).toBe('polyline');
    expect(s.snap?.kind).toBe('rectangle');
    expect(rationalise(s.ring).changed).toBe(false);
    expect(closedOf(sketchReducer(s, { type: 'undoSnap' })).ring).toEqual(ringAt(polylineRect));
  });

  it('a polyline that is already square, clearly angled, or has a small notch keeps its corners', () => {
    const square: Metres[] = [[0, 0], [20, 0], [20, 12], [0, 12]];
    const angled: Metres[] = [[0, 0], [20, 0], [28, 12], [0, 12]];
    for (const corners of [square, angled]) {
      const s = closedOf(polyline(corners));
      expect(s.snap).toBeUndefined();
      expect(s.ring).toEqual(ringAt(corners));
    }
    expect(closedOf(polyline([[0, 0], [20, 0], [20, 11], [19, 11], [19, 12], [0, 12]])).ring).toHaveLength(6);
  });
});

describe('snap/undo state machine table', () => {
  const crooked = freehand(crookedRect);
  const plain = freehand([[0, 0], [24, 3], [9, 17]]);
  const placed = polyline([[0, 0], [24, 3], [9, 17]]);
  const drawing = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: at(0, 0) }]);
  const idle = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }]);

  const rows: [string, SketchState, SketchAction, (next: SketchState, prev: SketchState) => void][] = [
    ['closed+snap, undoSnap', crooked, { type: 'undoSnap' }, (n, p) => {
      expect(n.kind).toBe('closed');
      expect('snap' in n).toBe(false);
      expect(closedOf(n).ring).toEqual(closedOf(p).snap!.original);
    }],
    ['closed no snap (freehand), undoSnap', plain, { type: 'undoSnap' }, (n, p) => expect(n).toBe(p)],
    ['closed no snap (polyline), undoSnap', placed, { type: 'undoSnap' }, (n, p) => expect(n).toBe(p)],
    ['drawing, undoSnap', drawing, { type: 'undoSnap' }, (n, p) => expect(n).toBe(p)],
    ['idle, undoSnap', idle, { type: 'undoSnap' }, (n, p) => expect(n).toBe(p)],
    ['needType, undoSnap', { kind: 'needType' }, { type: 'undoSnap' }, (n, p) => expect(n).toBe(p)],
    ['none, undoSnap', initialSketch, { type: 'undoSnap' }, (n, p) => expect(n).toBe(p)],
    ['closed+snap, redraw', crooked, { type: 'redraw' }, (n) => { expect(n.kind).toBe('idle'); expect('snap' in n).toBe(false); }],
    ['closed+snap, setStoreys', crooked, { type: 'setStoreys', value: 6 }, (n, p) => expect(closedOf(n).snap).toBe(closedOf(p).snap)],
    ['closed+snap, strokeEnd', crooked, { type: 'strokeEnd' }, (n, p) => expect(n).toBe(p)],
    ['closed+snap, strokeStart', crooked, { type: 'strokeStart', point: at(1, 1) }, (n, p) => expect(n).toBe(p)],
    ['closed+snap, parcelCleared', crooked, { type: 'parcelCleared' }, (n) => expect(n.kind).toBe('none')],
  ];

  it.each(rows)('%s', (_name, state, action, check) => check(sketchReducer(state, action), state));

  it('invariant over every state in the table: a snap implies a closed freehand ring that differs from snap.original', () => {
    for (const [, state] of rows) {
      if (state.kind === 'closed' && state.snap) {
        expect(state.mode).toBe('freehand');
        expect(state.snap.original).not.toEqual(state.ring);
      }
    }
  });
});

describe('snap property test (seeded) over noisy rectangles, L-shapes and triangles', () => {
  const shapes: Metres[][] = [
    [[0, 0], [20, 0], [20, 12], [0, 12]],
    [[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]],
    [[0, 0], [24, 3], [9, 17]],
  ];

  it('holds the six invariants across 240 random strokes', () => {
    const rand = rng(424242);
    let snaps = 0;
    for (let i = 0; i < 240; i++) {
      const shape = shapes[i % shapes.length];
      const scale = 0.5 + rand() * 3;
      const moved = rotate(shape.map(([x, y]) => [x * scale, y * scale] as Metres), rand() * 360);
      const noisy = jitter(moved, rand, rand() * 0.5);
      const ordered = rand() < 0.5 ? noisy : [...noisy].reverse();
      const s = freehand(ordered);
      if (s.kind !== 'closed') continue;
      const ring = s.ring;

      expect(ringSelfIntersects(ring.map(project))).toBe(false);
      expect(rationalise(ring).changed).toBe(false);

      if (s.snap) {
        snaps++;
        expect(s.snap.original).not.toEqual(ring);
        expect(Math.abs(polygonAreaM2(ring) - polygonAreaM2(s.snap.original))).toBeLessThanOrEqual(MAX_AREA_CHANGE_FRACTION * polygonAreaM2(s.snap.original) + 1e-6);
        const undone = sketchReducer(s, { type: 'undoSnap' });
        expect(closedOf(undone).ring).toBe(s.snap.original);
        expect(closedOf(undone).ring).toEqual(s.snap.original);
        expect(sketchReducer(undone, { type: 'undoSnap' })).toBe(undone);
      } else {
        expect(sketchReducer(s, { type: 'undoSnap' })).toBe(s);
      }

      const poly = polyline(ordered);
      if (poly.kind !== 'closed') continue;
      expect(poly.ring).toHaveLength(ordered.length);
      expect(ringSelfIntersects(poly.ring.map(project))).toBe(false);
      if (poly.snap) expect(poly.snap.original).toEqual(ringAt(ordered));
    }
    expect(snaps).toBeGreaterThan(40);
  });
});

describe('dims, trim and mass follow the ring through snap and undo', () => {
  const parcel = parcelRect(-10, -10, 40, 30);

  it('footprint area follows the snapped ring and then the restored ring', () => {
    const s = closedOf(freehand(crookedRect));
    const undone = closedOf(sketchReducer(s, { type: 'undoSnap' }));
    for (const trim of [false, true]) {
      const a = footprintOf(s.ring, parcel, trim);
      const b = footprintOf(undone.ring, parcel, trim);
      if (a.kind !== 'ok' || b.kind !== 'ok') throw new Error('expected ok footprints');
      expect(a.areaM2).toBeCloseTo(polygonAreaM2(s.ring), 2);
      expect(b.areaM2).toBeCloseTo(polygonAreaM2(s.snap!.original), 2);
    }
    const w = (r: typeof s.ring) => measureSketch(r, true, parcel)!;
    expect(Math.abs(w(s.ring).widthM - 20)).toBeLessThan(1);
    expect(w(undone.ring).widthM).not.toBe(w(s.ring).widthM);
  });

  it('trim still clips a snapped ring that crosses the parcel boundary', () => {
    const s = closedOf(freehand([[30.2, 5.4], [52, 5], [52.3, 18], [30, 17.6]]));
    expect(s.snap).toBeDefined();
    const trimmed = footprintOf(s.ring, parcel, true);
    const full = footprintOf(s.ring, parcel, false);
    if (trimmed.kind !== 'ok' || full.kind !== 'ok') throw new Error('expected ok footprints');
    expect(trimmed.areaM2).toBeLessThan(full.areaM2);
    expect(measureSketch(s.ring, true, parcel)!.within).toBe(false);
  });
});
