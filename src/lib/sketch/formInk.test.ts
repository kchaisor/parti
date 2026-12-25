import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { canRedo, canUndo, designReducer, initialDesign, type Design, type DesignAction } from './design';
import { formStatus, formSuggestions, type DrawnForm, type FormInk } from './formInk';

const view = { center: [145, -37.8] as Position, zoom: 19, bearing: 0, pitch: 60 };
const stroke = (n: number) => [{ x: n, y: 0 }, { x: n, y: 50 }];
const ring: Position[] = [[145, -37.8], [145.0002, -37.8], [145.0002, -37.7999], [145, -37.7999]];
const form: DrawnForm = { ring, heightM: 10.2 };
const run = (actions: DesignAction[], from: Design = initialDesign) => actions.reduce(designReducer, from);
const start = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: 'multi-storey-apartment' }, { type: 'setMode', mode: 'form' }]);
const add = (n: number): DesignAction => ({ type: 'addStroke', stroke: stroke(n), view });
const strokes = (d: Design) => (d.sketch.kind === 'drawing' ? d.sketch.ink?.strokes.map((s) => s[0].x) : null);

describe('formSuggestions', () => {
  it('keeps the drawn height in whole storeys', () => {
    expect(formSuggestions(10.2)).toMatchObject({ storeys: 3, floorHeightM: 3.4 });
    expect(formSuggestions(2.6)).toMatchObject({ storeys: 1, floorHeightM: 2.6 });
  });
});

describe('3D sketch strokes', () => {
  it('collects strokes, and undo and redo take one at a time', () => {
    let d = run([add(1), add(2), add(3)], start);
    expect(strokes(d)).toEqual([1, 2, 3]);
    d = run([{ type: 'undo' }, { type: 'undo' }], d);
    expect(strokes(d)).toEqual([1]);
    d = run([{ type: 'redo' }], d);
    expect(strokes(d)).toEqual([1, 2]);
    d = run([add(9)], d);
    expect(strokes(d)).toEqual([1, 2, 9]);
    expect(canRedo(d)).toBe(false);
  });

  it('builds only once the newest strokes have been read, at the drawn height', () => {
    let d = run([add(1), { type: 'readForm', form }, add(2), { type: 'buildForm' }], start);
    expect(d.sketch.kind).toBe('drawing');
    d = run([{ type: 'readForm', form }, { type: 'buildForm' }], d);
    expect(d.sketch).toMatchObject({ kind: 'closed', confirmed: true, mode: 'form', suggestions: { storeys: 3, floorHeightM: 3.4 } });
  });

  it('undo after building or cancelling brings the strokes back, and redo returns the building', () => {
    const built = run([add(1), add(2), { type: 'readForm', form }, { type: 'buildForm' }], start);
    const back = run([{ type: 'undo' }], built);
    expect(strokes(back)).toEqual([1, 2]);
    expect(run([{ type: 'redo' }], back).sketch.kind).toBe('closed');
    const cleared = run([{ type: 'cancel' }], back);
    expect(cleared.sketch.kind).toBe('idle');
    expect(canUndo(cleared)).toBe(true);
    expect(strokes(run([{ type: 'undo' }], cleared))).toEqual([1, 2]);
  });

  it('never leaves a building showing once every stroke is undone', () => {
    const d = run([add(1), { type: 'readForm', form }, { type: 'undo' }], start);
    expect(d.sketch).toMatchObject({ kind: 'drawing', ink: { strokes: [], form: null, reading: false } });
  });
});

describe('formStatus', () => {
  const ink: FormInk = { strokes: [stroke(1)], undone: [], view, reading: false, form: null };
  it('says when it cannot read the lines, when they are flat, and the height when it can', () => {
    expect(formStatus(ink)).toMatch(/can't read/i);
    expect(formStatus({ ...ink, form: { ring, heightM: null } })).toMatch(/flat outline/);
    expect(formStatus({ ...ink, form })).toContain('10.2 m high, 3 storeys');
  });
});
