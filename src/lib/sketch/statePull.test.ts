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
