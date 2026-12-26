import { describe, expect, it } from 'vitest';
import { axoOf, boxOf } from './axo';
import { BUILDING_TYPES } from './buildingTypes';
import { canUndo, designReducer, initialDesign, type Design, type DesignAction } from './design';
import { buildingKey, buildingOnly, readBuilding, type SavedBuilding } from './savedBuilding';
import { allLots, nextName, readLot, readOpen, removeLot, withOption, writeLot, writeOpen, type SavedLot } from './savedLots';
import { at, parcelRect, ringAt } from './testGeo';

const run = (actions: DesignAction[], from: Design = initialDesign) => actions.reduce(designReducer, from);
const ring = ringAt([[0, 0], [20, 0], [20, 10], [0, 10]]);
const made = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: BUILDING_TYPES[0].id }, { type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved: false } }]);
const buildingOf = (d: Design): SavedBuilding => {
  if (d.sketch.kind !== 'closed') throw new Error('no building');
  return buildingOnly(d.sketch);
};
const roundTrip = (v: unknown) => readBuilding(JSON.parse(JSON.stringify(v)));

/** A building as saved on 26 Dec 2026. Never edit it: designs like this are on people's devices, so it must always open. */
const SAVED_26_DEC_2026 = {
  kind: 'closed',
  buildingType: 'multi-storey-apartment',
  mode: 'freehand',
  ring: [[144.98, -37.8], [144.9803, -37.8], [144.9803, -37.7998], [144.98, -37.7998]],
  suggestions: { storeys: 6, floorHeightM: 3.1, trim: false, edited: { storeys: true, floorHeightM: true } },
  confirmed: true,
  snap: { original: [[144.98, -37.8], [144.98031, -37.8], [144.9803, -37.7998], [144.98, -37.7998]], kind: 'rectangle' },
  split: { cut: [[144.98015, -37.8], [144.98015, -37.7998]], left: { storeys: 4 }, right: { storeys: 6 } },
  entrances: [[144.98, -37.7999]],
  groundUse: 'mixed',
  option: 'a',
};

describe('reading a saved building', () => {
  it('opens a building saved by the first version', () => {
    expect(roundTrip(SAVED_26_DEC_2026)).toEqual(SAVED_26_DEC_2026);
  });

  it('brings back everything about a building, and nothing about what was being done to it', () => {
    const busy = run([{ type: 'setStoreys', value: 7 }, { type: 'setEntrances', entrances: [at(0, 5)] }, { type: 'setGroundUse', use: 'mixed' }, { type: 'selectEdge', edge: 1 }, { type: 'openTypePicker' }], made);
    const back = roundTrip(buildingOf(busy))!;
    expect(back).toEqual(buildingOf(busy));
    expect(back).not.toHaveProperty('changingType');
    expect(back).not.toHaveProperty('selectedEdge');
  });

  it('turns away anything damaged instead of guessing', () => {
    const bad: unknown[] = [null, 'x', [], {}, { ...SAVED_26_DEC_2026, ring: [[1, 2]] }, { ...SAVED_26_DEC_2026, ring: [[1, null], [1, 2], [3, 4]] }, { ...SAVED_26_DEC_2026, buildingType: 'castle' }];
    bad.push({ ...SAVED_26_DEC_2026, suggestions: { ...SAVED_26_DEC_2026.suggestions, storeys: 0 } }, { ...SAVED_26_DEC_2026, split: { cut: [[1, 2], [3, 4]], left: { storeys: 2 } } }, { ...SAVED_26_DEC_2026, groundUse: 'zoo' });
    for (const b of bad) expect(readBuilding(b)).toBeNull();
  });

  it('compares the building, not how it was drawn', () => {
    const b = buildingOf(made);
    expect(buildingKey({ ...b, option: 'x', mode: 'polyline' })).toBe(buildingKey(b));
    expect(buildingKey({ ...b, groundUse: 'mixed' })).not.toBe(buildingKey(b));
    expect(buildingKey({ ...b, suggestions: { ...b.suggestions, storeys: 9 } })).not.toBe(buildingKey(b));
  });
});

describe('opening an option', () => {
  const design = { ...buildingOf(made), suggestions: { ...buildingOf(made).suggestions, storeys: 9 }, option: 'b' };

  it('is one undo step, and undo brings back the option it came from', () => {
    const saved = run([{ type: 'setOption', id: 'a' }], made);
    expect(saved.past).toHaveLength(made.past.length);
    const opened = run([{ type: 'openDesign', design }], saved);
    expect(buildingOf(opened)).toMatchObject({ option: 'b', suggestions: { storeys: 9 } });
    expect(buildingOf(run([{ type: 'undo' }], opened))).toMatchObject({ option: 'a', suggestions: { storeys: 4 } });
  });

  it('on a lot that has just been picked, starts with nothing to undo', () => {
    const d = run([{ type: 'parcelSelected' }, { type: 'openDesign', design }]);
    expect(d.sketch.kind).toBe('closed');
    expect(canUndo(d)).toBe(false);
    expect(run([{ type: 'openDesign', design }]).sketch.kind).toBe('none');
  });

  it('keeps the option while editing, and drops it on a new drawing', () => {
    const edited = run([{ type: 'openDesign', design }, { type: 'stepStoreys', by: 1 }], made);
    expect(buildingOf(edited).option).toBe('b');
    const redrawn = run([{ type: 'redraw' }, { type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved: false } }], edited);
    expect(buildingOf(redrawn)).not.toHaveProperty('option');
  });
});

function memoryStore() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k), key: (i: number) => [...map.keys()][i] ?? null, get length() { return map.size; } };
}

describe('lots kept on the device', () => {
  const lot = (pfi: string, savedAt: number): SavedLot => ({ pfi, savedAt, geometry: parcelRect(0, 0, 40, 60), at: at(5, 5), options: [] });

  it('lists lots newest first, and counts a damaged one instead of hiding it', () => {
    const store = memoryStore();
    writeLot(store, lot('1', 10));
    writeLot(store, lot('2', 20));
    store.setItem('parti.lot.3', '{"pfi":');
    store.setItem('other', 'x');
    expect(allLots(store)).toMatchObject({ lots: [{ pfi: '2' }, { pfi: '1' }], unreadable: 1 });
    removeLot(store, '2');
    expect(readLot(store, '2')).toBeNull();
    writeOpen(store, '1');
    expect(readOpen(store)).toBe('1');
    writeOpen(store, null);
    expect(readOpen(store)).toBeNull();
  });

  it('keeps an option it cannot read when another is saved', () => {
    const store = memoryStore();
    writeLot(store, { ...lot('1', 1), options: [{ id: 'new', name: 'Option A', design: { from: 'a later version' } }] });
    writeLot(store, withOption(readLot(store, '1')!, 'b', buildingOf(made)));
    expect(readLot(store, '1')!.options).toMatchObject([{ id: 'new', design: { from: 'a later version' } }, { id: 'b', name: 'Option B' }]);
  });

  it('names options by the first free letter', () => {
    expect(nextName([])).toBe('Option A');
    expect(nextName([{ name: 'Option A' }, { name: 'Tall' }, { name: 'Option C' }])).toBe('Option B');
  });
});

describe('the drawing used to compare', () => {
  const lot = parcelRect(0, 0, 40, 60);
  const colour = 'c';

  it('shows the front and one side of a box, with its roof last', () => {
    const { faces } = axoOf([{ ring: ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]), base: 0, height: 3, colour }], lot, 180);
    expect(faces.map((f) => f.light < 1)).toEqual([true, true, false]);
  });

  it('draws the same thing whichever way the outline runs', () => {
    const ringA = ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]);
    const draw = (r: typeof ringA) => axoOf([{ ring: r, base: 0, height: 3, colour }], lot, 180).faces.length;
    expect(draw([...ringA].reverse())).toBe(draw(ringA));
  });

  it('puts lower floors first and fits a box around everything', () => {
    const solid = (base: number, c: string) => ({ ring: ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]), base, height: base + 3, colour: c });
    const axo = axoOf([solid(3, 'up'), solid(0, 'down')], lot, null);
    expect(axo.faces.map((f) => f.colour)).toEqual(['down', 'down', 'down', 'up', 'up', 'up']);
    const [x0, y0, x1, y1] = boxOf([axo]);
    for (const [x, y] of axo.faces.flatMap((f) => f.points)) expect(x >= x0 && x <= x1 && y >= y0 && y <= y1).toBe(true);
  });
});
