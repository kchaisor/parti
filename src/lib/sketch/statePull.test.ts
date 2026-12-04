import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from './buildingTypes';
import { footprintOf } from './clip';
import { gfaM2 } from './mass';
import { measureSketch } from './measure';
import { sketchReducer, initialSketch, type SketchAction, type SketchState } from './state';
import { at, parcelRect, ringAt } from './testGeo';
import { PUSH_PULL_BOUNDARY_CLEARANCE_M } from './tolerances';

const TYPE = BUILDING_TYPES[0].id;
const run = (actions: SketchAction[], from: SketchState = initialSketch) => actions.reduce(sketchReducer, from);
const rectPts = [at(0, 0), at(20, 0), at(20, 10), at(0, 10)];
const drawn: SketchAction[] = [{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, ...rectPts.map((point): SketchAction => ({ type: 'addVertex', point })), { type: 'finish' }];
const unconfirmed = () => run(drawn);
const confirmed = () => run([...drawn, { type: 'confirm' }]);
type Closed = Extract<SketchState, { kind: 'closed' }>;
const closed = (s: SketchState) => s as Closed;
const parcel = parcelRect(-5, -5, 40, 20);
const pull = (s: SketchState, edge: number, from: [number, number], to: [number, number], p = parcel) =>
  run([{ type: 'pullStart', edge, point: at(...from) }, { type: 'pullMove', point: at(...to), parcel: p }], s);
const ALL: SketchAction[] = [
  { type: 'selectEdge', edge: 0 },
  { type: 'pullStart', edge: 0, point: at(10, 0) },
  { type: 'pullMove', point: at(10, -3), parcel: null },
  { type: 'pullEnd' },
  { type: 'pullCancel' },
];

describe('pull only after confirm', () => {
  it('is ignored in none, needType, idle, drawing and unconfirmed closed', () => {
    const states: SketchState[] = [
      initialSketch,
      run([{ type: 'parcelSelected' }]),
      run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }]),
      run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: at(0, 0) }, { type: 'addVertex', point: at(5, 0) }]),
      unconfirmed(),
    ];
    for (const s of states) for (const a of ALL) expect(sketchReducer(s, a)).toBe(s);
  });

  it('starts, moves and ends after confirm', () => {
    const s = pull(confirmed(), 1, [20, 5], [24, 5]);
    const c = closed(s);
    expect(c.confirmed).toBe(true);
    expect(c.selectedEdge).toBe(1);
    expect(c.pull).toMatchObject({ edge: 1, offsetM: expect.closeTo(4, 6), clamped: 'none' });
    expect(c.ring).not.toEqual(closed(confirmed()).ring);
    const ended = closed(sketchReducer(s, { type: 'pullEnd' }));
    expect(ended.pull).toBeUndefined();
    expect(ended.selectedEdge).toBe(1);
    expect(ended.confirmed).toBe(true);
    expect(ended.ring).toEqual(c.ring);
  });

  it('rejects a bad edge, a second start, and an edge with a parallel neighbour', () => {
    const base = confirmed();
    expect(sketchReducer(base, { type: 'pullStart', edge: 7, point: at(0, 0) })).toBe(base);
    expect(sketchReducer(base, { type: 'pullStart', edge: -1, point: at(0, 0) })).toBe(base);
    const started = sketchReducer(base, { type: 'pullStart', edge: 1, point: at(20, 5) });
    expect(sketchReducer(started, { type: 'pullStart', edge: 2, point: at(10, 10) })).toBe(started);
    const spike = { ...closed(base), ring: ringAt([[0, 0], [10, 0], [20, 0], [10, 10]]) };
    expect(sketchReducer(spike, { type: 'pullStart', edge: 0, point: at(5, 0) })).toBe(spike);
  });
});

describe('selectEdge', () => {
  it('selects, deselects, validates the index and is a no-op mid-pull', () => {
    const base = confirmed();
    const sel = sketchReducer(base, { type: 'selectEdge', edge: 2 });
    expect(closed(sel).selectedEdge).toBe(2);
    expect(sketchReducer(sel, { type: 'selectEdge', edge: 9 })).toBe(sel);
    expect(closed(sketchReducer(sel, { type: 'selectEdge', edge: null })).selectedEdge).toBeUndefined();
    expect(sketchReducer(base, { type: 'selectEdge', edge: null })).toBe(base);
    const mid = sketchReducer(sel, { type: 'pullStart', edge: 2, point: at(10, 10) });
    expect(sketchReducer(mid, { type: 'selectEdge', edge: null })).toBe(mid);
  });
});

describe('pullMove', () => {
  it('is path independent: the ring depends on the start ring and the current point only', () => {
    const start = sketchReducer(confirmed(), { type: 'pullStart', edge: 1, point: at(20, 5) });
    const move = (s: SketchState, x: number, y: number) => sketchReducer(s, { type: 'pullMove', point: at(x, y), parcel });
    const direct = move(start, 26, 7);
    const wandering = [[30, 5], [14, 2], [100, -50], [-3, 3], [26, 7]].reduce((s, [x, y]) => move(s, x, y), start);
    expect(closed(wandering).ring).toEqual(closed(direct).ring);
    expect(closed(wandering).pull).toEqual(closed(direct).pull);
  });

  it('records the clamp and returns to the start ring at offset 0', () => {
    const start = sketchReducer(confirmed(), { type: 'pullStart', edge: 1, point: at(20, 5) });
    const far = closed(sketchReducer(start, { type: 'pullMove', point: at(500, 5), parcel }));
    expect(far.pull).toMatchObject({ clamped: 'boundary' });
    expect(far.pull!.offsetM).toBeCloseTo(20 - PUSH_PULL_BOUNDARY_CLEARANCE_M, 3);
    const back = closed(sketchReducer(sketchReducer(start, { type: 'pullMove', point: at(500, 5), parcel }), { type: 'pullMove', point: at(20, 5), parcel }));
    expect(back.ring).toEqual(closed(start).pull!.startRing);
    expect(back.pull).toMatchObject({ offsetM: 0, clamped: 'none' });
    const inward = closed(sketchReducer(start, { type: 'pullMove', point: at(-500, 5), parcel }));
    expect(inward.pull!.clamped).toBe('min-size');
  });

  it('with no parcel there is no boundary clamp', () => {
    const s = closed(pull(confirmed(), 1, [20, 5], [200, 5], null as never));
    expect(s.pull!.clamped).toBe('none');
  });

  it('is ignored with no pull in progress', () => {
    const base = confirmed();
    expect(sketchReducer(base, { type: 'pullMove', point: at(30, 5), parcel })).toBe(base);
  });
});

describe('pullEnd and pullCancel', () => {
  const withSnap = (): SketchState => ({ ...closed(confirmed()), snap: { original: rectPts, kind: 'rectangle' } });

  it('commit clears the pull and the snap, and keeps confirmed', () => {
    const s = sketchReducer(pull(withSnap(), 1, [20, 5], [24, 5]), { type: 'pullEnd' });
    expect(closed(s).snap).toBeUndefined();
    expect(closed(s).pull).toBeUndefined();
    expect(closed(s).confirmed).toBe(true);
    expect(sketchReducer(s, { type: 'undoSnap' })).toBe(s);
  });

  it('a click with no movement keeps the snap and selects the edge', () => {
    const s = closed(run([{ type: 'pullStart', edge: 1, point: at(20, 5) }, { type: 'pullEnd' }], withSnap()));
    expect(s.snap).toBeDefined();
    expect(s.selectedEdge).toBe(1);
    expect(s.ring).toEqual(closed(withSnap()).ring);
  });

  it('undo snap is ignored while a pull is in progress', () => {
    const mid = pull(withSnap(), 1, [20, 5], [24, 5]);
    expect(sketchReducer(mid, { type: 'undoSnap' })).toBe(mid);
  });

  it('cancel restores the start ring, drops the pull, keeps the selection and the snap', () => {
    const s = closed(sketchReducer(pull(withSnap(), 1, [20, 5], [24, 5]), { type: 'pullCancel' }));
    expect(s.ring).toEqual(closed(withSnap()).ring);
    expect(s.pull).toBeUndefined();
    expect(s.selectedEdge).toBe(1);
    expect(s.snap).toBeDefined();
    const idle = confirmed();
    expect(sketchReducer(idle, { type: 'pullCancel' })).toBe(idle);
    expect(sketchReducer(idle, { type: 'pullEnd' })).toBe(idle);
  });
});

describe('clearing', () => {
  const mid = () => pull(confirmed(), 1, [20, 5], [24, 5]);

  it('redraw and parcelCleared drop selection and pull', () => {
    expect(sketchReducer(mid(), { type: 'redraw' })).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline' });
    expect(sketchReducer(mid(), { type: 'parcelCleared' })).toEqual({ kind: 'none' });
    expect(sketchReducer(mid(), { type: 'parcelSelected' })).toEqual({ kind: 'needType' });
  });

  it('opening the type picker cancels a pull and clears the selection, keeping the original ring', () => {
    const s = closed(sketchReducer(mid(), { type: 'openTypePicker' }));
    expect(s.pull).toBeUndefined();
    expect(s.selectedEdge).toBeUndefined();
    expect(s.changingType).toBe(true);
    expect(s.ring).toEqual(closed(confirmed()).ring);
    const chosen = closed(sketchReducer(s, { type: 'chooseType', id: TYPE }));
    expect(chosen.changingType).toBeUndefined();
    expect(chosen.confirmed).toBe(true);
  });

  it('opening the type picker with only a selection clears it and keeps the edited ring', () => {
    const edited = sketchReducer(mid(), { type: 'pullEnd' });
    const s = closed(sketchReducer(edited, { type: 'openTypePicker' }));
    expect(s.selectedEdge).toBeUndefined();
    expect(s.ring).toEqual(closed(edited).ring);
  });
});

describe('edits keep the dragged ring', () => {
  const edited = () => sketchReducer(pull(confirmed(), 1, [20, 5], [25, 5]), { type: 'pullEnd' });

  it('setStoreys, setFloorHeight and setTrim keep the ring and the selection', () => {
    const ring = closed(edited()).ring;
    for (const a of [{ type: 'setStoreys', value: 7 }, { type: 'setFloorHeight', value: 3.3 }, { type: 'setTrim', trim: true }] as SketchAction[]) {
      const s = closed(sketchReducer(edited(), a));
      expect(s.ring).toEqual(ring);
      expect(s.selectedEdge).toBe(1);
      expect(s.confirmed).toBe(true);
    }
    expect(closed(sketchReducer(edited(), { type: 'setStoreys', value: 7 })).suggestions.storeys).toBe(7);
  });

  it('setTrim mid-pull keeps the pull going', () => {
    const mid = pull(confirmed(), 1, [20, 5], [25, 5]);
    const s = closed(sketchReducer(mid, { type: 'setTrim', trim: true }));
    expect(s.pull).toBeDefined();
    expect(s.ring).toEqual(closed(mid).ring);
  });

  it('footprint area, GFA and trimming derive from the dragged ring', () => {
    const c = closed(edited());
    const fp = footprintOf(c.ring, parcel, false);
    expect(fp.kind === 'ok' && fp.areaM2).toBeCloseTo(25 * 10, 3);
    expect(gfaM2(fp.kind === 'ok' ? fp.areaM2 : 0, c.suggestions.storeys)).toBeCloseTo(25 * 10 * 4, 2);
    const tight = parcelRect(0, 0, 22, 10);
    const trimmed = footprintOf(c.ring, tight, true);
    expect(trimmed.kind === 'ok' && trimmed.trimmed).toBe(true);
    expect(trimmed.kind === 'ok' && trimmed.areaM2).toBeCloseTo(22 * 10, 3);
  });
});

describe('boundary clamp against the panel check', () => {
  it('after a far outward pull and release the outline still reads inside the parcel', () => {
    const s = run([{ type: 'pullStart', edge: 1, point: at(20, 5) }, { type: 'pullMove', point: at(500, 5), parcel }, { type: 'pullEnd' }], confirmed());
    expect(closed(s).pull).toBeUndefined();
    const m = measureSketch(closed(s).ring, true, parcel)!;
    expect(m.within).toBe(true);
    expect(m.outsideVertices).toBe(0);
  });
});

describe('vertex and hinge pulls', () => {
  const ringOf = (s: SketchState) => closed(s).ring;
  const start = (a: SketchAction) => sketchReducer(confirmed(), a);
  const move = (s: SketchState, x: number, y: number, p: typeof parcel | null = parcel) => sketchReducer(s, { type: 'pullMove', point: at(x, y), parcel: p });
  const base = () => ringOf(confirmed());
  const same = (a: number[], b: number[]) => expect(a).toEqual(b);

  it('a vertex pull moves only that vertex, freely, and records the kind and index', () => {
    const s = move(start({ type: 'pullStart', kind: 'vertex', vertex: 2, point: at(20, 10) }), 23, 13);
    const c = closed(s);
    expect(c.pull).toMatchObject({ kind: 'vertex', vertex: 2, clamped: 'none', offsetM: expect.closeTo(Math.hypot(3, 3), 3) });
    expect(c.selectedVertex).toBe(2);
    expect(c.selectedEdge).toBeUndefined();
    expect(c.ring[2][0]).toBeCloseTo(at(23, 13)[0], 8);
    for (const k of [0, 1, 3]) same(c.ring[k], base()[k]);
  });

  it('preserves the grab offset: the vertex follows the pointer without jumping to it', () => {
    const vertex = move(start({ type: 'pullStart', kind: 'vertex', vertex: 2, point: at(21, 11) }), 24, 14);
    const v = closed(vertex);
    expect(v.ring[2][0]).toBeCloseTo(at(23, 13)[0], 8);
    expect(v.ring[2][1]).toBeCloseTo(at(23, 13)[1], 8);
    expect(v.pull?.offsetM).toBeCloseTo(Math.hypot(3, 3), 3);
    for (const k of [0, 1, 3]) same(v.ring[k], base()[k]);
    const hinge = closed(move(start({ type: 'pullStart', kind: 'hinge', edge: 1, vertex: 2, point: at(20, 8) }), 25, 14));
    expect(hinge.ring[2][0]).toBeCloseTo(at(25, 16)[0], 8);
    expect(hinge.ring[2][1]).toBeCloseTo(at(25, 16)[1], 8);
    same(hinge.ring[1], base()[1]);
  });

  it('a hinge pull records the pivot, keeps it fixed, moves the near end off the original line and selects the edge', () => {
    const s = move(start({ type: 'pullStart', kind: 'hinge', edge: 1, vertex: 2, point: at(20, 10) }), 25, 14);
    const c = closed(s);
    expect(c.pull).toMatchObject({ kind: 'hinge', edge: 1, vertex: 2, pivot: 1 });
    expect(c.selectedEdge).toBe(1);
    expect(c.selectedVertex).toBeUndefined();
    same(c.ring[1], base()[1]);
    expect(c.ring[2][0]).toBeCloseTo(at(25, 14)[0], 8);
    expect(c.ring[2][1]).toBeCloseTo(at(25, 14)[1], 8);
    same(c.ring[0], base()[0]);
    same(c.ring[3], base()[3]);
    const hingeStart = start({ type: 'pullStart', kind: 'hinge', edge: 1, vertex: 1, point: at(20, 2) });
    expect(closed(hingeStart).pull).toMatchObject({ vertex: 1, pivot: 2 });
  });

  it('a hinge or vertex start does not need canPushPullEdge: it works beside a near-parallel neighbour', () => {
    const spike = { ...closed(confirmed()), ring: ringAt([[0, 0], [10, 0], [20, 0], [10, 10]]) };
    expect(sketchReducer(spike, { type: 'pullStart', edge: 0, point: at(5, 0) })).toBe(spike);
    expect(closed(sketchReducer(spike, { type: 'pullStart', kind: 'hinge', edge: 0, vertex: 0, point: at(1, 0) })).pull).toMatchObject({ kind: 'hinge' });
    expect(closed(sketchReducer(spike, { type: 'pullStart', kind: 'vertex', vertex: 1, point: at(10, 0) })).pull).toMatchObject({ kind: 'vertex' });
  });

  it('rejects bad indices and a vertex that does not belong to the edge', () => {
    const b = confirmed();
    expect(sketchReducer(b, { type: 'pullStart', kind: 'vertex', vertex: 4, point: at(0, 0) })).toBe(b);
    expect(sketchReducer(b, { type: 'pullStart', kind: 'vertex', vertex: -1, point: at(0, 0) })).toBe(b);
    expect(sketchReducer(b, { type: 'pullStart', kind: 'hinge', edge: 0, vertex: 2, point: at(0, 0) })).toBe(b);
    expect(sketchReducer(b, { type: 'pullStart', kind: 'hinge', edge: 9, vertex: 0, point: at(0, 0) })).toBe(b);
    const started = start({ type: 'pullStart', kind: 'vertex', vertex: 0, point: at(0, 0) });
    expect(sketchReducer(started, { type: 'pullStart', kind: 'vertex', vertex: 1, point: at(20, 0) })).toBe(started);
  });

  it('the wrap-around edge pivots on the right vertex', () => {
    const s = closed(start({ type: 'pullStart', kind: 'hinge', edge: 3, vertex: 0, point: at(0, 2) }));
    expect(s.pull).toMatchObject({ edge: 3, vertex: 0, pivot: 3 });
  });

  it('clamps at the parcel boundary with 2 cm clearance and reports boundary', () => {
    const s = closed(move(start({ type: 'pullStart', kind: 'vertex', vertex: 2, point: at(20, 10) }), 300, 200));
    expect(s.pull!.clamped).toBe('boundary');
    expect(measureSketch(s.ring, true, parcel)!.within).toBe(true);
    expect(measureSketch(s.ring, true, parcel)!.minBoundaryM).toBeGreaterThanOrEqual(PUSH_PULL_BOUNDARY_CLEARANCE_M - 1e-6);
    const h = closed(move(start({ type: 'pullStart', kind: 'hinge', edge: 1, vertex: 2, point: at(20, 10) }), 300, 200));
    expect(h.pull!.clamped).toBe('boundary');
    expect(measureSketch(h.ring, true, parcel)!.within).toBe(true);
  });

  it('a move that cannot be applied holds a valid ring and does not return null mid-gesture', () => {
    const s = closed(move(start({ type: 'pullStart', kind: 'vertex', vertex: 0, point: at(0, 0) }), 40, 30, null));
    expect(s.ring.flat().every(Number.isFinite)).toBe(true);
    expect(s.pull).toBeDefined();
    const bad = sketchReducer(start({ type: 'pullStart', kind: 'vertex', vertex: 0, point: at(0, 0) }), { type: 'pullMove', point: [NaN, 0], parcel });
    expect(closed(bad).ring).toEqual(base());
    expect(closed(bad).pull).toBeDefined();
  });

  it('is path independent and returns exactly to the start ring when the pointer returns', () => {
    const st = start({ type: 'pullStart', kind: 'vertex', vertex: 1, point: at(20, 0) });
    const direct = move(st, 15, 4);
    const wandering = [[300, 300], [-9, 4], [15, 4]].reduce((s, [x, y]) => move(s, x, y), st);
    expect(closed(wandering).ring).toEqual(closed(direct).ring);
    expect(closed(move(direct, 20, 0)).ring).toEqual(base());
    expect(closed(move(direct, 20, 0)).pull).toMatchObject({ offsetM: 0, clamped: 'none' });
  });

  it('commit with a real move clears the snap; a click keeps it and selects the vertex', () => {
    const snapped = (): SketchState => ({ ...closed(confirmed()), snap: { original: rectPts, kind: 'rectangle' } });
    const clicked = closed(run([{ type: 'pullStart', kind: 'vertex', vertex: 2, point: at(20, 10) }, { type: 'pullEnd' }], snapped()));
    expect(clicked.snap).toBeDefined();
    expect(clicked.selectedVertex).toBe(2);
    expect(clicked.pull).toBeUndefined();
    expect(clicked.ring).toEqual(base());
    const dragged = closed(run([{ type: 'pullStart', kind: 'hinge', edge: 0, vertex: 1, point: at(20, 0) }, { type: 'pullMove', point: at(22, -2), parcel }, { type: 'pullEnd' }], snapped()));
    expect(dragged.snap).toBeUndefined();
    expect(dragged.selectedEdge).toBe(0);
  });

  it('pullCancel restores the start ring and keeps the selection', () => {
    const c = closed(sketchReducer(move(start({ type: 'pullStart', kind: 'vertex', vertex: 3, point: at(0, 10) }), -2, 14), { type: 'pullCancel' }));
    expect(c.ring).toEqual(base());
    expect(c.pull).toBeUndefined();
    expect(c.selectedVertex).toBe(3);
  });

  it('selecting an edge drops a vertex selection and the other way round; selectEdge null clears both', () => {
    const v = run([{ type: 'pullStart', kind: 'vertex', vertex: 2, point: at(20, 10) }, { type: 'pullEnd' }], confirmed());
    const e = closed(sketchReducer(v, { type: 'selectEdge', edge: 1 }));
    expect(e.selectedEdge).toBe(1);
    expect(e.selectedVertex).toBeUndefined();
    expect(closed(sketchReducer(v, { type: 'selectEdge', edge: null })).selectedVertex).toBeUndefined();
    const back = closed(run([{ type: 'pullStart', kind: 'vertex', vertex: 0, point: at(0, 0) }, { type: 'pullEnd' }], e));
    expect(back.selectedEdge).toBeUndefined();
    expect(back.selectedVertex).toBe(0);
  });

  it('redraw, openTypePicker and parcelCleared drop the vertex selection and any vertex pull', () => {
    const mid = move(start({ type: 'pullStart', kind: 'vertex', vertex: 2, point: at(20, 10) }), 22, 12);
    expect(sketchReducer(mid, { type: 'redraw' })).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline' });
    const picker = closed(sketchReducer(mid, { type: 'openTypePicker' }));
    expect(picker.pull).toBeUndefined();
    expect(picker.selectedVertex).toBeUndefined();
    expect(picker.ring).toEqual(base());
  });

  it.each([['vertex', { type: 'pullStart', kind: 'vertex', vertex: 0, point: at(0, 0) }], ['hinge', { type: 'pullStart', kind: 'hinge', edge: 0, vertex: 0, point: at(0, 0) }]] as [string, SketchAction][])('a %s start is ignored until confirmed', (_k, a) => {
    const u = unconfirmed();
    expect(sketchReducer(u, a)).toBe(u);
  });
});
