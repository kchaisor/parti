import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from './buildingTypes';
import { canRedo, canUndo, designReducer, initialDesign, type Design, type DesignAction } from './design';
import { historyKey } from './keys';
import type { SketchState } from './state';
import { at } from './testGeo';

const run = (actions: DesignAction[], from: Design = initialDesign) => actions.reduce(designReducer, from);
const ring = [at(0, 0), at(20, 0), at(20, 10), at(0, 10)];
const open: DesignAction[] = [{ type: 'parcelSelected' }, { type: 'chooseType', id: BUILDING_TYPES[0].id }];
const loop: DesignAction[] = [{ type: 'strokeStart', point: ring[0] }, { type: 'strokeMove', point: ring[1] }, { type: 'strokeEnd', outline: { ring, curved: false } }];
const closed = (d: Design) => d.sketch as Extract<SketchState, { kind: 'closed' }>;
const pull: DesignAction[] = [{ type: 'pullStart', edge: 1, point: at(20, 5) }, { type: 'pullMove', point: at(24, 5), parcel: null }, { type: 'pullEnd' }];

describe('draw a loop, get the building', () => {
  it('opens in freehand, and lifting the pen makes the building with no confirm step', () => {
    expect(run(open).sketch).toMatchObject({ kind: 'idle', mode: 'freehand' });
    expect(closed(run([...open, ...loop]))).toMatchObject({ kind: 'closed', confirmed: true, suggestions: { storeys: 4, edited: { storeys: false } } });
  });

  it('closing a polyline makes the building too', () => {
    const d = run([...open, { type: 'setMode', mode: 'polyline' }, ...ring.map((point): DesignAction => ({ type: 'addVertex', point })), { type: 'finish' }]);
    expect(closed(d).confirmed).toBe(true);
  });

  it('never squares up a curved outline', () => {
    const wonky = [at(0, 0), at(20, 0.5), at(20.5, 10), at(0, 10.4)];
    const end = (curved: boolean) => closed(run([...open, ...loop.slice(0, 2), { type: 'strokeEnd', outline: { ring: wonky, curved } }]));
    expect(end(true).ring).toEqual(wonky);
    expect(end(false).snap?.original).toEqual(wonky);
  });

  it('a loop that was too small leaves nothing to undo', () => {
    const d = run([...open, ...loop.slice(0, 2), { type: 'strokeEnd', outline: null }]);
    expect(d.sketch.kind).toBe('idle');
    expect(canUndo(d)).toBe(false);
  });
});

describe('undo and redo', () => {
  it('steps back through a pull and the drawing itself, then forward again', () => {
    const made = run([...open, ...loop]);
    const pulled = run(pull, made);
    expect(closed(pulled).ring).not.toEqual(closed(made).ring);
    const one = run([{ type: 'undo' }], pulled);
    expect(closed(one).ring).toEqual(closed(made).ring);
    const two = run([{ type: 'undo' }], one);
    expect(two.sketch.kind).toBe('idle');
    expect(canUndo(two)).toBe(false);
    const again = run([{ type: 'redo' }, { type: 'redo' }], two);
    expect(closed(again).ring).toEqual(closed(pulled).ring);
    expect(canRedo(again)).toBe(false);
  });

  it('Redraw can be undone, so a building is never lost by accident', () => {
    const made = run([...open, ...loop]);
    expect(closed(run([{ type: 'redraw' }, { type: 'undo' }], made)).ring).toEqual(closed(made).ring);
  });

  it('a run of storey changes is one step, and a new edit clears redo', () => {
    const made = run([...open, ...loop]);
    const taller = run([5, 6, 7].map((value): DesignAction => ({ type: 'setStoreys', value })), made);
    const back = run([{ type: 'undo' }], taller);
    expect(closed(back).suggestions.storeys).toBe(4);
    expect(canRedo(run([{ type: 'setTrim', trim: true }], back))).toBe(false);
  });

  it('ignores undo mid-pull, a cancelled pull and a selection, and forgets history on a new parcel', () => {
    const made = run([...open, ...loop]);
    const during = run(pull.slice(0, 2), made);
    expect(run([{ type: 'undo' }], during)).toBe(during);
    expect(run([{ type: 'pullCancel' }], during).past).toHaveLength(made.past.length);
    expect(run([{ type: 'selectEdge', edge: 1 }], made).past).toHaveLength(made.past.length);
    expect(run([{ type: 'parcelSelected' }], made)).toMatchObject({ past: [], future: [] });
  });

  it('uses the usual keys, but not inside a field', () => {
    expect(historyKey({ key: 'z', metaKey: true }, null)).toBe('undo');
    expect(historyKey({ key: 'Z', ctrlKey: true, shiftKey: true }, null)).toBe('redo');
    expect(historyKey({ key: 'y', ctrlKey: true }, null)).toBe('redo');
    expect(historyKey({ key: 'z', ctrlKey: true }, { tagName: 'INPUT' })).toBeNull();
    expect(historyKey({ key: 'z' }, null)).toBeNull();
  });
});
