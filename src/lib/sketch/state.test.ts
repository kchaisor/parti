import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from './buildingTypes';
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
});
