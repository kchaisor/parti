import { describe, expect, it } from 'vitest';
import { backspaceUndoes } from './keys';
import { BUILDING_TYPES } from './buildingTypes';
import { initialSketch, sketchReducer, type SketchAction } from './state';
import { at } from './testGeo';

const TYPE = BUILDING_TYPES[0].id;
const run = (actions: SketchAction[]) => actions.reduce(sketchReducer, initialSketch);
const polylineDrawing = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'addVertex', point: at(0, 0) }]);

describe('backspaceUndoes', () => {
  it('acts while drawing a polyline with focus on the map or body', () => {
    expect(backspaceUndoes(polylineDrawing, null)).toBe(true);
    expect(backspaceUndoes(polylineDrawing, { tagName: 'BODY' })).toBe(true);
    expect(backspaceUndoes(polylineDrawing, { tagName: 'CANVAS' })).toBe(true);
  });

  it('does not act when focus is in a text field, so typing is untouched', () => {
    for (const tagName of ['INPUT', 'input', 'TEXTAREA', 'SELECT']) expect(backspaceUndoes(polylineDrawing, { tagName })).toBe(false);
    expect(backspaceUndoes(polylineDrawing, { tagName: 'DIV', isContentEditable: true })).toBe(false);
  });

  it('does not act when there is nothing to undo', () => {
    const idle = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }]);
    const freehand = run([
      { type: 'parcelSelected' }, { type: 'chooseType', id: TYPE }, { type: 'setMode', mode: 'freehand' }, { type: 'strokeStart', point: at(0, 0) },
    ]);
    expect(backspaceUndoes(idle, null)).toBe(false);
    expect(backspaceUndoes(freehand, null)).toBe(false);
    expect(backspaceUndoes(initialSketch, null)).toBe(false);
  });
});
