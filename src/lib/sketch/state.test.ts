import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from './buildingTypes';
import { defaultSuggestions } from './mass';
import { STROKE_TOO_SMALL, initialSketch, sketchReducer, type SketchAction, type SketchState } from './state';
import { at, ringAt } from './testGeo';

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
});
