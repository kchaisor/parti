import { describe, expect, it } from 'vitest';
import { axoOf, boxOf, type Solid } from './axo';
import type { Ground } from '../ground';
import { BUILDING_TYPES } from './buildingTypes';
import { signedAreaM } from './clip';
import { canUndo, designReducer, initialDesign, type Design, type DesignAction } from './design';
import { designKey, readDesign } from './savedBuilding';
import { allLots, nextName, readLot, readOpen, removeLot, withOption, writeLot, writeOpen, type SavedLot } from './savedLots';
import { localProjector } from './projection';
import { buildingsOf, designOf, type SavedDesign } from './state';
import { ORIGIN, at, parcelRect, ringAt } from './testGeo';

const run = (actions: DesignAction[], from: Design = initialDesign) => actions.reduce(designReducer, from);
const ring = ringAt([[0, 0], [20, 0], [20, 10], [0, 10]]);
const made = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: BUILDING_TYPES[0].id }, { type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved: false } }]);
const saved = (d: Design): SavedDesign => {
  const design = designOf(d.sketch);
  if (!design) throw new Error('nothing built');
  return design;
};
const roundTrip = (v: unknown) => readDesign(JSON.parse(JSON.stringify(v)));

/** A building as saved on 26 Dec 2026. Never edit it: designs like this are on people's devices, so it must always open. */
const SAVED_26_DEC_2026 = {
  kind: 'closed',
  buildingType: 'multi-storey-apartment',
  mode: 'freehand',
  ring: [[144.98, -37.8], [144.9803, -37.8], [144.9803, -37.7998], [144.98, -37.7998]],
  suggestions: { storeys: 6, floorHeightM: 3.1, ownHeights: { 1: 4.5 }, trim: false, edited: { storeys: true, floorHeightM: true } },
  confirmed: true,
  snap: { original: [[144.98, -37.8], [144.98031, -37.8], [144.9803, -37.7998], [144.98, -37.7998]], kind: 'rectangle' },
  split: { cut: [[144.98015, -37.8], [144.98015, -37.7998]], left: { storeys: 4 }, right: { storeys: 6 } },
  entrances: [[144.98, -37.7999]],
  uses: [{ floor: 1, use: 'shops' }, { floor: 2, block: 'L', use: 'offices' }],
  steps: [{ from: 5, depthM: 3 }, { from: 6, depthM: 2, facingDeg: 180 }],
  layout: { cores: [{ at: [144.98015, -37.7999], lift: true }], corridors: [[144.98015, -37.7999]], kept: [[[144.98005, -37.79995], [144.9801, -37.79995]]], mix: { studio: 20, two: 50 }, minM2: { one: 48 } },
  others: [
    {
      buildingType: 'townhouses',
      mode: 'polyline',
      ring: [[144.9804, -37.8], [144.9806, -37.8], [144.9806, -37.7998]],
      suggestions: { storeys: 2, floorHeightM: 3, trim: false, edited: { storeys: false, floorHeightM: false } },
      confirmed: true,
    },
  ],
  slot: 1,
  option: 'a',
};

describe('reading a saved building', () => {
  it('opens a building saved by the first version', () => {
    expect(roundTrip(SAVED_26_DEC_2026)).toEqual(SAVED_26_DEC_2026);
  });

  it('brings back everything about a building, and nothing about what was being done to it', () => {
    const busy = run([{ type: 'setStoreys', value: 7 }, { type: 'setEntrances', entrances: [at(0, 5)] }, { type: 'setUse', floor: 1, use: 'shops' }, { type: 'setOwnHeight', floor: 2, value: 3.6 }, { type: 'setSteps', steps: [{ from: 6, depthM: 2 }] }, { type: 'setMix', mix: { mix: { two: 60 } } }, { type: 'selectEdge', edge: 1 }, { type: 'openTypePicker' }], made);
    const back = roundTrip(saved(busy))!;
    expect(back).toEqual(saved(busy));
    expect(back).not.toHaveProperty('changingType');
    expect(back).not.toHaveProperty('selectedEdge');
  });

  it('remembers which way round a core was turned', () => {
    const layout = { cores: [{ at: at(5, 5), lift: true, turn: { liftDeg: 270, along: true } }] };
    expect(roundTrip({ ...SAVED_26_DEC_2026, layout })).toMatchObject({ layout });
    expect(roundTrip({ ...SAVED_26_DEC_2026, layout: { cores: [{ ...layout.cores[0], turn: { along: true } }] } })).toBeNull();
  });

  it('turns away anything damaged instead of guessing', () => {
    const bad: unknown[] = [null, 'x', [], {}, { ...SAVED_26_DEC_2026, ring: [[1, 2]] }, { ...SAVED_26_DEC_2026, ring: [[1, null], [1, 2], [3, 4]] }, { ...SAVED_26_DEC_2026, buildingType: 'castle' }];
    bad.push({ ...SAVED_26_DEC_2026, suggestions: { ...SAVED_26_DEC_2026.suggestions, storeys: 0 } }, { ...SAVED_26_DEC_2026, split: { cut: [[1, 2], [3, 4]], left: { storeys: 2 } } }, { ...SAVED_26_DEC_2026, uses: [{ floor: 1, use: 'zoo' }] }, { ...SAVED_26_DEC_2026, others: [{ ring }] }, { ...SAVED_26_DEC_2026, layout: { mix: { two: 'lots' } } });
    for (const b of bad) expect(readDesign(b)).toBeNull();
  });

  it('compares the building, not how it was drawn', () => {
    const b = saved(made);
    expect(designKey({ ...b, option: 'x', mode: 'polyline' })).toBe(designKey(b));
    expect(designKey({ ...b, uses: [{ floor: 1, use: 'shops' }] })).not.toBe(designKey(b));
    expect(designKey({ ...b, suggestions: { ...b.suggestions, storeys: 9 } })).not.toBe(designKey(b));
  });
});

describe('opening an option', () => {
  const design = { ...saved(made), suggestions: { ...saved(made).suggestions, storeys: 9 }, option: 'b' };

  it('is one undo step, and undo brings back the option it came from', () => {
    const kept = run([{ type: 'setOption', id: 'a' }], made);
    expect(kept.past).toHaveLength(made.past.length);
    const opened = run([{ type: 'openDesign', design }], kept);
    expect(saved(opened)).toMatchObject({ option: 'b', suggestions: { storeys: 9 } });
    expect(saved(run([{ type: 'undo' }], opened))).toMatchObject({ option: 'a', suggestions: { storeys: 4 } });
  });

  it('on a lot that has just been picked, starts with nothing to undo', () => {
    const d = run([{ type: 'parcelSelected' }, { type: 'openDesign', design }]);
    expect(d.sketch.kind).toBe('closed');
    expect(canUndo(d)).toBe(false);
    expect(run([{ type: 'openDesign', design }]).sketch.kind).toBe('none');
  });

  it('keeps the option through edits, redrawing and more buildings', () => {
    const edited = run([{ type: 'openDesign', design }, { type: 'stepStoreys', by: 1 }], made);
    expect(saved(edited).option).toBe('b');
    const redrawn = run([{ type: 'redraw' }, { type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved: false } }], edited);
    expect(saved(redrawn).option).toBe('b');
    const two = run([{ type: 'copyBuilding', shift: [40, 0] }, { type: 'endPlacing' }, { type: 'selectBuilding', index: 0 }], edited);
    expect(saved(two).option).toBe('b');
    expect(saved(run([{ type: 'removeBuilding' }], two)).option).toBe('b');
  });

  it('keeps every building, whichever is being worked on', () => {
    const two = run([{ type: 'copyBuilding', shift: [40, 0] }, { type: 'endPlacing' }], made);
    const back = roundTrip(saved(two))!;
    expect(buildingsOf(back)).toHaveLength(2);
    expect(buildingsOf(back)).toEqual(buildingsOf(two.sketch));
    const other = run([{ type: 'selectBuilding', index: 0 }], two);
    expect(designKey(saved(other))).toBe(designKey(back));
    expect(designKey(back)).not.toBe(designKey(saved(made)));
    // While the next one is being drawn, the ones already there are still the design.
    expect(designKey(saved(run([{ type: 'addBuilding' }], two)))).toBe(designKey(back));
    expect(designOf(run([{ type: 'redraw' }], made).sketch)).toBeNull();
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
    writeLot(store, withOption(readLot(store, '1')!, 'b', saved(made)));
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
  const box = ringAt([[10, 10], [30, 10], [30, 40], [10, 40]]);
  const one = (solids: Solid[]) => ({ ring: solids[0].ring, solids });

  it('shows the front and one side of a box, with its roof last', () => {
    const { faces } = axoOf([one([{ ring: box, base: 0, height: 3, colour }])], lot, 180);
    expect(faces.map((f) => f.light < 1)).toEqual([true, true, false]);
  });

  it('draws the same thing whichever way the outline runs', () => {
    const draw = (r: typeof box) => axoOf([one([{ ring: r, base: 0, height: 3, colour }])], lot, 180).faces.length;
    expect(draw([...box].reverse())).toBe(draw(box));
  });

  it('puts lower floors first and fits a box around everything', () => {
    const solid = (base: number, c: string) => ({ ring: box, base, height: base + 3, colour: c });
    const axo = axoOf([one([solid(3, 'up'), solid(0, 'down')])], lot, null);
    expect(axo.faces.map((f) => f.colour)).toEqual(['down', 'down', 'down', 'up', 'up', 'up']);
    const [x0, y0, x1, y1] = boxOf([axo]);
    for (const [x, y] of axo.faces.flatMap((f) => f.points)) expect(x >= x0 && x <= x1 && y >= y0 && y <= y1).toBe(true);
  });

  it('draws the building nearest the street last, whichever order they come in', () => {
    const tower = (y: number, c: string) => one([{ ring: ringAt([[5, y], [35, y], [35, y + 12], [5, y + 12]]), base: 0, height: 30, colour: c }]);
    for (const list of [[tower(5, 'front'), tower(40, 'back')], [tower(40, 'back'), tower(5, 'front')]]) {
      expect(axoOf(list, lot, 180).faces.map((f) => f.colour)).toEqual(['back', 'back', 'back', 'front', 'front', 'front']);
    }
  });

  describe('on a slope', () => {
    const { project } = localProjector(ORIGIN);
    /** Falls 1 in 10 to the south, where the street is, with 50 m at the middle of the lot. */
    const ground: Ground = { at: (p) => 50 + (project(p)[1] - 30) / 10, datumM: 50, intervalM: 1, contours: [{ altitudeM: 50, line: [at(-20, 30), at(60, 30)] }, { altitudeM: 60, line: [at(-20, 130), at(60, 130)] }] };
    const area = (points: [number, number][]) => Math.abs(signedAreaM(points));
    const flat = axoOf([one([{ ring: box, base: 0, height: 3, colour }])], lot, 180);

    it('draws the lot on its ground, with the contours that cross it cut to the lot', () => {
      const { lot: [ring], contours } = axoOf([], lot, 180, ground);
      // Falling towards the viewer, it covers more of the page.
      expect(area(ring)).toBeGreaterThan(area(flat.lot[0]) * 1.05);
      expect(contours).toHaveLength(1);
      const [[ax, ay], [bx, by]] = [contours[0][0], contours[0][contours[0].length - 1]];
      const flatWidth = Math.hypot(40 * Math.cos(Math.PI / 6), 40 * Math.sin(Math.PI / 6) * Math.sin((38 * Math.PI) / 180));
      expect(Math.hypot(bx - ax, by - ay)).toBeCloseTo(flatWidth, 3);
    });

    it('leaves out what is under the ground, and nothing above it', () => {
      const walls = (base: number, height: number) => axoOf([one([{ ring: box, base, height, colour }])], lot, 180, ground).faces.filter((f) => f.light < 1).reduce((n, f) => n + area(f.points), 0);
      // The ground runs from 2 m below the datum at the front of the box to 1 m above it at the back.
      expect(walls(-10, 1)).toBeCloseTo(walls(-5, 1), 6);
      expect(walls(1, 4)).toBeCloseTo(flat.faces.filter((f) => f.light < 1).reduce((n, f) => n + area(f.points), 0), 6);
      expect(walls(-10, -3)).toBe(0);
    });
  });
});
