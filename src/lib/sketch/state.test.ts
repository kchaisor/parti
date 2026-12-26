import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from './buildingTypes';
import { defaultSuggestions } from './mass';
import { STROKE_TOO_SMALL, canUndoVertex, initialSketch, sketchReducer, type SketchAction, type SketchState } from './state';
import { at, ringAt } from './testGeo';
import { locksParcelSelection } from '../../useSketch';

const TYPE = BUILDING_TYPES[0].id;
const run = (actions: SketchAction[], from: SketchState = initialSketch) => actions.reduce(sketchReducer, from);
const square = [at(0, 0), at(10, 0), at(10, 10), at(0, 10)];
const polylineClosed = () => run([
  { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE },
  ...square.map((point): SketchAction => ({ type: 'addVertex', point })), { type: 'finish' },
]);

describe('building types', () => {
  it('include the multi-storey apartment example', () => {
    expect(BUILDING_TYPES.map((t) => t.label)).toContain('Multi-storey apartment');
  });
});

describe('sketch state machine', () => {
  it('requires a type before drawing is possible', () => {
    const s = run([{ type: 'parcelSelected' }]);
    expect(s.kind).toBe('needType');
    expect(sketchReducer(s, { type: 'addVertex', point: at(1, 1) })).toBe(s);
    expect(sketchReducer(s, { type: 'strokeStart', point: at(1, 1) })).toBe(s);
    expect(sketchReducer(s, { type: 'setMode', mode: 'freehand' })).toBe(s);
  });

  it('ignores unknown types and does nothing without a parcel', () => {
    const needType = run([{ type: 'parcelSelected' }]);
    expect(sketchReducer(needType, { type: 'chooseType', id: 'nope' })).toBe(needType);
    expect(sketchReducer(initialSketch, { type: 'chooseType', id: TYPE })).toBe(initialSketch);
    expect(sketchReducer(initialSketch, { type: 'addVertex', point: at(0, 0) })).toBe(initialSketch);
  });

  it('draws a polyline and closes it with at least three vertices', () => {
    const s = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: square[0] }, { type: 'addVertex', point: square[1] }]);
    expect(s.kind).toBe('drawing');
    expect(sketchReducer(s, { type: 'finish' })).toBe(s);
    const closed = polylineClosed();
    expect(closed).toMatchObject({ kind: 'closed', mode: 'polyline', buildingType: TYPE });
    expect((closed as { ring: unknown[] }).ring).toHaveLength(4);
  });

  it('refuses to close a zero-area outline', () => {
    const s = run([
      { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE },
      ...[at(0, 0), at(5, 0), at(10, 0)].map((point): SketchAction => ({ type: 'addVertex', point })),
    ]);
    expect(sketchReducer(s, { type: 'finish' })).toBe(s);
  });

  it('ignores a repeated vertex', () => {
    const s = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: square[0] }]);
    expect(sketchReducer(s, { type: 'addVertex', point: square[0] })).toBe(s);
  });

  it('cancel drops the in-progress sketch back to idle and keeps type and mode', () => {
    const s = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: square[0] }, { type: 'cancel' }]);
    expect(s).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline' });
  });

  it('cannot cancel, finish, add vertices or change mode or type on a closed outline', () => {
    const closed = polylineClosed();
    for (const a of [
      { type: 'cancel' }, { type: 'finish' }, { type: 'addVertex', point: at(3, 3) },
      { type: 'setMode', mode: 'freehand' }, { type: 'chooseType', id: TYPE }, { type: 'strokeStart', point: at(1, 1) },
    ] as SketchAction[]) expect(sketchReducer(closed, a)).toBe(closed);
    expect(sketchReducer(closed, { type: 'redraw' })).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline' });
  });

  it('cannot switch mode or type mid-draw, and cannot freehand in polyline mode', () => {
    const drawing = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: square[0] }]);
    expect(sketchReducer(drawing, { type: 'setMode', mode: 'freehand' })).toBe(drawing);
    expect(sketchReducer(drawing, { type: 'chooseType', id: TYPE })).toBe(drawing);
    expect(sketchReducer(drawing, { type: 'strokeMove', point: at(1, 1) })).toBe(drawing);
    expect(sketchReducer(drawing, { type: 'strokeEnd' })).toBe(drawing);
    const idle = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }]);
    expect(sketchReducer(idle, { type: 'strokeStart', point: at(1, 1) })).toBe(idle);
  });

  it('freehand stroke ends as a simplified closed outline', () => {
    const stroke = ringAt([[0, 0], [5, 0], [10, 0], [10, 5], [10, 10], [5, 10], [0, 10], [0, 5], [0, 0.1]]);
    const s = run([
      { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'setMode', mode: 'freehand' },
      { type: 'strokeStart', point: stroke[0] },
      ...stroke.slice(1).map((point): SketchAction => ({ type: 'strokeMove', point })),
      { type: 'strokeEnd' },
    ]);
    expect(s).toMatchObject({ kind: 'closed', mode: 'freehand' });
    expect((s as { ring: unknown[] }).ring).toHaveLength(4);
  });

  it('a tiny freehand stroke returns to idle with a notice', () => {
    const s = run([
      { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'setMode', mode: 'freehand' },
      { type: 'strokeStart', point: at(0, 0) }, { type: 'strokeMove', point: at(0.1, 0) }, { type: 'strokeEnd' },
    ]);
    expect(s).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'freehand', notice: STROKE_TOO_SMALL });
  });

  it('selecting a new parcel resets and clearing removes the sketch', () => {
    expect(sketchReducer(polylineClosed(), { type: 'parcelSelected' })).toEqual({ kind: 'needType' });
    expect(sketchReducer(polylineClosed(), { type: 'parcelCleared' })).toEqual({ kind: 'none' });
  });

  describe('suggestions and confirm', () => {
    const closedOf = () => polylineClosed() as Extract<SketchState, { kind: 'closed' }>;

    it('a closed outline starts unconfirmed with guess defaults and trim off', () => {
      const s = closedOf();
      expect(s.confirmed).toBe(false);
      expect(s.suggestions).toEqual(defaultSuggestions());
      expect(s.suggestions.trim).toBe(false);
    });

    it('freehand closes with the same defaults', () => {
      const stroke = ringAt([[0, 0], [5, 0], [10, 0], [10, 5], [10, 10], [5, 10], [0, 10], [0, 5], [0, 0.1]]);
      const s = run([
        { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'setMode', mode: 'freehand' },
        { type: 'strokeStart', point: stroke[0] },
        ...stroke.slice(1).map((point): SketchAction => ({ type: 'strokeMove', point })),
        { type: 'strokeEnd' },
      ]) as Extract<SketchState, { kind: 'closed' }>;
      expect(s.suggestions).toEqual(defaultSuggestions());
      expect(s.confirmed).toBe(false);
    });

    it('edits storeys and height and marks them as the user value', () => {
      const s = run([{ type: 'setStoreys', value: 6 }, { type: 'setFloorHeight', value: 3.2 }], closedOf()) as Extract<SketchState, { kind: 'closed' }>;
      expect(s.suggestions).toMatchObject({ storeys: 6, floorHeightM: 3.2, edited: { storeys: true, floorHeightM: true } });
    });

    it('editing one value leaves the other labelled as a guess', () => {
      const s = sketchReducer(closedOf(), { type: 'setStoreys', value: 2 }) as Extract<SketchState, { kind: 'closed' }>;
      expect(s.suggestions.edited).toEqual({ storeys: true, floorHeightM: false });
    });

    it('rejects invalid storeys and heights', () => {
      const s = closedOf();
      for (const value of [0, -2, 2.5, NaN]) expect(sketchReducer(s, { type: 'setStoreys', value })).toBe(s);
      for (const value of [0, -1, NaN, Infinity]) expect(sketchReducer(s, { type: 'setFloorHeight', value })).toBe(s);
    });

    it('toggles trim', () => {
      const on = sketchReducer(closedOf(), { type: 'setTrim', trim: true }) as Extract<SketchState, { kind: 'closed' }>;
      expect(on.suggestions.trim).toBe(true);
      expect((sketchReducer(on, { type: 'setTrim', trim: false }) as typeof on).suggestions.trim).toBe(false);
    });

    it('confirm sets the flag, keeps the values, and is idempotent', () => {
      const edited = run([{ type: 'setStoreys', value: 5 }, { type: 'confirm' }], closedOf()) as Extract<SketchState, { kind: 'closed' }>;
      expect(edited.confirmed).toBe(true);
      expect(edited.suggestions.storeys).toBe(5);
      expect(sketchReducer(edited, { type: 'confirm' })).toBe(edited);
    });

    it('edits after confirm keep it confirmed so the mass updates live', () => {
      const s = run([{ type: 'confirm' }, { type: 'setStoreys', value: 9 }, { type: 'setTrim', trim: true }], closedOf()) as Extract<SketchState, { kind: 'closed' }>;
      expect(s).toMatchObject({ confirmed: true, suggestions: { storeys: 9, trim: true } });
    });

    it('suggestion actions do nothing outside a closed outline', () => {
      const idle = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }]);
      for (const a of [{ type: 'setStoreys', value: 3 }, { type: 'setFloorHeight', value: 3 }, { type: 'setTrim', trim: true }, { type: 'confirm' }] as SketchAction[]) {
        expect(sketchReducer(idle, a)).toBe(idle);
        expect(sketchReducer(initialSketch, a)).toBe(initialSketch);
      }
    });

    it('redraw, clear, and a new parcel remove the confirmed mass', () => {
      const confirmed = run([{ type: 'confirm' }], closedOf());
      expect(sketchReducer(confirmed, { type: 'redraw' })).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline' });
      expect(sketchReducer(confirmed, { type: 'parcelCleared' })).toEqual({ kind: 'none' });
      expect(sketchReducer(confirmed, { type: 'parcelSelected' })).toEqual({ kind: 'needType' });
    });

    it('Esc (cancel) does not drop a closed or confirmed outline', () => {
      const confirmed = run([{ type: 'confirm' }], closedOf());
      expect(sketchReducer(confirmed, { type: 'cancel' })).toBe(confirmed);
    });
  });

  describe('undo last polyline point', () => {
    const drawing = (n: number) => run([
      { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE },
      ...square.slice(0, n).map((point): SketchAction => ({ type: 'addVertex', point })),
    ]);

    it('removes the last vertex: 3 points become 2', () => {
      const s = sketchReducer(drawing(3), { type: 'undoVertex' });
      expect(s).toMatchObject({ kind: 'drawing', mode: 'polyline' });
      expect((s as { points: unknown[] }).points).toEqual(square.slice(0, 2));
    });

    it('can undo down to one point and then restart by adding a vertex', () => {
      const one = sketchReducer(drawing(2), { type: 'undoVertex' });
      expect((one as { points: unknown[] }).points).toEqual([square[0]]);
      expect(sketchReducer(one, { type: 'addVertex', point: square[2] })).toMatchObject({ kind: 'drawing' });
    });

    it('with one vertex returns to idle in the same mode with no notice', () => {
      const s = sketchReducer(drawing(1), { type: 'undoVertex' });
      expect(s).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline' });
      expect('notice' in s).toBe(false);
    });

    it('is ignored when idle, closed, freehand, needType or none', () => {
      const idle = drawing(0);
      expect(sketchReducer(idle, { type: 'undoVertex' })).toBe(idle);
      const closed = polylineClosed();
      expect(sketchReducer(closed, { type: 'undoVertex' })).toBe(closed);
      const freehand = run([
        { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'setMode', mode: 'freehand' },
        { type: 'strokeStart', point: at(0, 0) }, { type: 'strokeMove', point: at(5, 5) },
      ]);
      expect(freehand.kind).toBe('drawing');
      expect(sketchReducer(freehand, { type: 'undoVertex' })).toBe(freehand);
      const needType = run([{ type: 'parcelSelected' }]);
      expect(sketchReducer(needType, { type: 'undoVertex' })).toBe(needType);
      expect(sketchReducer(initialSketch, { type: 'undoVertex' })).toBe(initialSketch);
    });

    it('canUndoVertex is true only while drawing a polyline', () => {
      expect(canUndoVertex(drawing(2))).toBe(true);
      expect(canUndoVertex(drawing(0))).toBe(false);
      expect(canUndoVertex(polylineClosed())).toBe(false);
      expect(canUndoVertex(initialSketch)).toBe(false);
    });
  });

  describe('change building type', () => {
    const closedOf = () => polylineClosed() as Extract<SketchState, { kind: 'closed' }>;

    it('opens the picker on idle, drawing and closed without losing anything', () => {
      const closed = run([{ type: 'setStoreys', value: 7 }, { type: 'setTrim', trim: true }, { type: 'confirm' }], closedOf()) as Extract<SketchState, { kind: 'closed' }>;
      const open = sketchReducer(closed, { type: 'openTypePicker' }) as Extract<SketchState, { kind: 'closed' }>;
      expect(open).toMatchObject({ kind: 'closed', changingType: true, confirmed: true, ring: closed.ring, suggestions: closed.suggestions });

      const drawing = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: square[0] }, { type: 'addVertex', point: square[1] }]);
      expect(sketchReducer(drawing, { type: 'openTypePicker' })).toMatchObject({ kind: 'drawing', changingType: true, points: [square[0], square[1]] });

      const idle = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }]);
      expect(sketchReducer(idle, { type: 'openTypePicker' })).toEqual({ ...idle, changingType: true });
    });

    it('does nothing without a parcel or before a type is chosen', () => {
      const needType = run([{ type: 'parcelSelected' }]);
      expect(sketchReducer(needType, { type: 'openTypePicker' })).toBe(needType);
      expect(sketchReducer(initialSketch, { type: 'openTypePicker' })).toBe(initialSketch);
    });

    it('choosing a type, including the same one, closes the picker and keeps the outline, suggestions and confirmed flag', () => {
      const closed = run([{ type: 'setStoreys', value: 7 }, { type: 'confirm' }, { type: 'openTypePicker' }], closedOf()) as Extract<SketchState, { kind: 'closed' }>;
      const chosen = sketchReducer(closed, { type: 'chooseType', id: TYPE }) as Extract<SketchState, { kind: 'closed' }>;
      expect(chosen.changingType).toBeUndefined();
      expect('changingType' in chosen).toBe(false);
      expect(chosen).toMatchObject({ kind: 'closed', buildingType: TYPE, confirmed: true, ring: closed.ring, suggestions: closed.suggestions });
    });

    it('updates buildingType when a different type is chosen', () => {
      const open = sketchReducer(closedOf(), { type: 'openTypePicker' }) as Extract<SketchState, { kind: 'closed' }>;
      const chosen = sketchReducer({ ...open, buildingType: 'previous' }, { type: 'chooseType', id: TYPE });
      expect(chosen).toMatchObject({ kind: 'closed', buildingType: TYPE });
    });

    it('keeps a drawing in progress when the type is chosen', () => {
      const drawing = run([
        { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: square[0] },
        { type: 'openTypePicker' }, { type: 'chooseType', id: TYPE },
      ]);
      expect(drawing).toEqual({ kind: 'drawing', buildingType: TYPE, mode: 'polyline', points: [square[0]] });
    });

    it('idle chooseType still switches type and clears the picker', () => {
      const s = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'openTypePicker' }, { type: 'chooseType', id: TYPE }]);
      expect(s).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline' });
    });

    it('chooseType is still ignored on drawing and closed when the picker is closed, and rejects unknown ids', () => {
      const closed = closedOf();
      expect(sketchReducer(closed, { type: 'chooseType', id: TYPE })).toBe(closed);
      const open = sketchReducer(closed, { type: 'openTypePicker' });
      expect(sketchReducer(open, { type: 'chooseType', id: 'nope' })).toBe(open);
    });

    it('the picker survives undo, cancel and redraw so it is not silently dropped', () => {
      const drawing = run([
        { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: square[0] }, { type: 'openTypePicker' },
      ]);
      expect(sketchReducer(drawing, { type: 'undoVertex' })).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline', changingType: true });
      expect(sketchReducer(drawing, { type: 'cancel' })).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline', changingType: true });
      const closed = sketchReducer(closedOf(), { type: 'openTypePicker' });
      expect(sketchReducer(closed, { type: 'redraw' })).toEqual({ kind: 'idle', buildingType: TYPE, mode: 'polyline', changingType: true });
    });

    it('keeps the parcel-selection lock as is while the picker is open', () => {
      for (const s of [
        sketchReducer(closedOf(), { type: 'openTypePicker' }),
        sketchReducer(run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }]), { type: 'openTypePicker' }),
      ]) expect(locksParcelSelection(s)).toBe(true);
    });

    it('selecting or clearing a parcel resets the picker', () => {
      const open = sketchReducer(closedOf(), { type: 'openTypePicker' });
      expect(sketchReducer(open, { type: 'parcelSelected' })).toEqual({ kind: 'needType' });
      expect(sketchReducer(open, { type: 'parcelCleared' })).toEqual({ kind: 'none' });
    });
  });
});

describe('storeys guessed from the building type', () => {
  const drawn = (id: string) => run([
    { type: 'parcelSelected' }, { type: 'chooseType', id },
    ...square.map((point): SketchAction => ({ type: 'addVertex', point })), { type: 'finish' },
  ]);
  const storeysOf = (s: SketchState) => s.kind === 'closed' && s.suggestions.storeys;

  it('starts a house lower than an apartment building', () => {
    expect([storeysOf(drawn('house')), storeysOf(drawn('multi-storey-apartment'))]).toEqual([2, 4]);
  });

  it('guesses again when the type changes, but never over a value you typed', () => {
    const toHouse: SketchAction[] = [{ type: 'openTypePicker' }, { type: 'chooseType', id: 'house' }];
    expect(storeysOf(run(toHouse, drawn('multi-storey-apartment')))).toBe(2);
    expect(storeysOf(run([{ type: 'setStoreys', value: 6 }, ...toHouse], drawn('multi-storey-apartment')))).toBe(6);
  });
});
