import { describe, expect, it } from 'vitest';
import { BUILDING_TYPES } from '../lib/sketch/buildingTypes';
import { defaultSuggestions } from '../lib/sketch/mass';
import { ringAt } from '../lib/sketch/testGeo';
import type { SketchState } from '../lib/sketch/state';
import { hiddenFor } from './hidden';

const fakeMap = (pitch: number) =>
  ({
    getCenter: () => ({ lng: 144.98, lat: -37.8 }),
    getZoom: () => 18,
    getPitch: () => pitch,
    getBearing: () => 0,
    getVerticalFieldOfView: () => 36.87,
    getCanvas: () => ({ clientHeight: 800 }),
    project: () => ({ x: 0, y: 0 }),
  }) as never;

const ring = ringAt([[0, 0], [20, 0], [20, 10], [0, 10]]);
const closed = (over: object = {}) => ({ kind: 'closed', buildingType: BUILDING_TYPES[0].id, mode: 'polyline', ring, suggestions: defaultSuggestions(), confirmed: true, ...over }) as SketchState;

describe('hiddenFor', () => {
  it('hides nothing in plan, before Confirm, or without a mass', () => {
    expect(hiddenFor(fakeMap(0), closed())).toBeNull();
    expect(hiddenFor(fakeMap(60), closed({ confirmed: false }))).toBeNull();
    expect(hiddenFor(fakeMap(60), closed({ suggestions: { ...defaultSuggestions(), storeys: 0 } }))).toBeNull();
    expect(hiddenFor(fakeMap(60), { kind: 'none' })).toBeNull();
  });

  it('hides the walls and corners facing away once the map is pitched', () => {
    const h = hiddenFor(fakeMap(60), closed())!;
    expect(h.edges.some(Boolean)).toBe(true);
    expect(h.edges.some((e) => !e)).toBe(true);
    expect(h.vertices.some(Boolean)).toBe(true);
  });
});
