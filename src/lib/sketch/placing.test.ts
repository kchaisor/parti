import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { blocksOf } from './blocks';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import { fitToStandards } from './fitStandards';
import { defaultSuggestions } from './mass';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { copyShift, dragShift, dragTurn, evenShifts, gapBetween, gapShift, mainAngleDeg, moveBuilding, moverOf } from './placing';
import { checkStandards } from './standardChecks';
import { buildingsOf, slotOf, type Building } from './state';
import { tiersOf } from './stepBacks';
import { planApartments } from './apartments';
import { heightsOf } from './floors';
import { parcelEdges } from './streetEdge';
import { ORIGIN, at, parcelRect, ringAt } from './testGeo';

const lot = parcelRect(0, 0, 100, 60);
const box = (x: number, y: number, w = 20, d = 12) => ringAt([[x, y], [x + w, y], [x + w, y + d], [x, y + d]]);
const m = (p: Position) => localProjector(ORIGIN).project(p);
const shift = (ring: Position[], s: Metres) => ring.map(moverOf({ shift: s, turnDeg: 0, about: ring[0] }));
const corner = (ring: Position[]) => m(ring[0]).map((v) => Math.round(v * 10) / 10);

function run(actions: DesignAction[], from: Design = initialDesign): Design {
  return actions.reduce(designReducer, from);
}
const draw = (ring: Position[]): DesignAction[] => [{ type: 'setMode', mode: 'polyline' }, ...ring.map((point): DesignAction => ({ type: 'addVertex', point })), { type: 'finish' }];
const one = run([{ type: 'parcelSelected' }, { type: 'chooseType', id: 'multi-storey-apartment' }, ...draw(box(10, 10))]);
const closed = (d: Design) => {
  if (d.sketch.kind !== 'closed') throw new Error(d.sketch.kind);
  return d.sketch;
};

describe('gaps', () => {
  it('measures the clear distance, and 0 for an overlap or one inside the other', () => {
    expect(gapBetween(box(0, 0), box(29, 0)).m).toBeCloseTo(9, 3);
    expect(gapBetween(box(0, 0), box(23, 16)).m).toBeCloseTo(5, 3);
    expect(gapBetween(box(0, 0), box(10, 5)).m).toBe(0);
    expect(gapBetween(box(0, 0), box(5, 5, 2, 2)).m).toBe(0);
  });

  it('sets the gap by moving one building, and stops at the boundary', () => {
    const [a, b] = [box(10, 10), box(40, 10)];
    expect(gapBetween(shift(b, gapShift(b, 6, lot, [a])!), a).m).toBeCloseTo(6, 2);
    expect(gapBetween(shift(b, gapShift(b, 200, lot, [a])!), a).m).toBeCloseTo(49.98, 1);
  });

  it('goes sideways when the boundary is in the way, and leaves the third building its space', () => {
    const [a, b] = [box(10, 30), box(33, 0.1)];
    const wide = shift(b, gapShift(b, 25, lot, [a])!);
    expect(gapBetween(wide, a).m).toBeCloseTo(25, 1);
    const third = box(60, 0.1);
    const held = shift(b, gapShift(b, 25, lot, [a, third])!);
    expect(gapBetween(held, third).m).toBeGreaterThan(0);
  });

  it('evens out a row of three and leaves an even row alone', () => {
    const row = [box(5, 10), box(28, 10), box(70, 10)];
    const shifts = evenShifts(row, lot)!;
    const after = row.map((r, i) => shift(r, shifts[i]));
    expect(shifts[0]).toEqual([0, 0]);
    expect(gapBetween(after[0], after[1]).m).toBeCloseTo(12.5, 2);
    expect(gapBetween(after[1], after[2]).m).toBeCloseTo(12.5, 2);
    expect(evenShifts(after, lot)).toBeNull();
    expect(evenShifts(row.slice(0, 2), lot)).toBeNull();
  });
});

describe('copying', () => {
  it('lands 9 m away when there is room, closer when there is not, and says no when nothing fits', () => {
    const a = box(10, 10);
    expect(gapBetween(shift(a, copyShift(a, lot, [])!), a).m).toBeCloseTo(9, 2);
    expect(gapBetween(shift(a, copyShift(a, parcelRect(5, 5, 57, 24), [])!), a).m).toBeCloseTo(6, 2);
    expect(copyShift(a, parcelRect(5, 5, 45, 24), [])).toBeNull();
  });

  it('skips ground other buildings stand on', () => {
    const rings = [box(2, 2)];
    for (let i = 0; i < 5; i++) rings.push(shift(rings[0], copyShift(rings[0], lot, rings.slice(1))!));
    for (const a of rings) for (const b of rings) if (a !== b) expect(gapBetween(a, b).m).toBeGreaterThan(2.9);
  });
});

describe('dragging', () => {
  const a = box(10, 10);
  it('goes where it is dragged, stops at another building and slides along it', () => {
    expect(dragShift(a, [0, 0], [5, 3], lot, [])).toEqual({ shift: [5, 3], held: false });
    const held = dragShift(a, [0, 0], [15, 6], lot, [box(40, 0, 10, 60)]);
    expect(held.held).toBe(true);
    expect(held.shift[0]).toBeCloseTo(9.98, 1);
    expect(held.shift[1]).toBeCloseTo(6, 1);
  });

  it('slides along the boundary and never leaves the lot', () => {
    const { shift: s } = dragShift(a, [0, 0], [30, -40], lot, []);
    expect(s[0]).toBeCloseTo(30, 1);
    expect(s[1]).toBeCloseTo(-9.98, 1);
  });

  it('lets a building that starts outside be brought back in', () => {
    expect(dragShift(box(-5, 10), [0, 0], [-1, 0], lot, [])).toEqual({ shift: [-1, 0], held: false });
  });

  it('turns in whole degrees, lines up when nearly square, and stops at a neighbour', () => {
    expect(dragTurn(a, 0, 20.4, null, []).turnDeg).toBeCloseTo(20, 6);
    expect(dragTurn(a, 0, 88, lot, []).turnDeg).toBeCloseTo(90, 3);
    const tight = dragTurn(box(10, 10), 0, 45, lot, [box(10, 23, 20, 5)]);
    expect(tight.held).toBe(true);
    expect(tight.turnDeg).toBeLessThan(15);
  });
});

describe('moving everything a building holds', () => {
  it('turns the outline, cuts and entrances together, so blocks keep their areas', () => {
    const b: Building = {
      buildingType: 'multi-storey-apartment', mode: 'polyline', ring: box(0, 0), confirmed: true, suggestions: defaultSuggestions(4),
      split: { cut: [at(8, 0), at(8, 12)], left: { storeys: 2 }, right: { storeys: 4 } }, entrances: [at(20, 6)], snap: { original: box(0, 0), kind: 'rectangle' },
    };
    const moved = moveBuilding(b, { shift: [30, 5], turnDeg: 90, about: at(0, 0) });
    const areas = (x: Building) => blocksOf(x.ring, x.split!).map((k) => [k.storeys, Math.round(polygonAreaM2(k.ring))]);
    expect(areas(moved)).toEqual(areas(b));
    const [x, y] = m(moved.entrances![0]);
    expect([x, y].map(Math.round)).toEqual([24, 25]);
    expect(moved.snap!.original).toEqual(moved.ring);
    expect(Math.abs(mainAngleDeg(moved.ring))).toBeCloseTo(90, 3);
  });
});

describe('moving floors and apartment layouts', () => {
  const plate = box(10, 10, 40, 18);
  const plain: Building = { buildingType: 'multi-storey-apartment', mode: 'polyline', ring: plate, confirmed: true, suggestions: { ...defaultSuggestions(5), ownHeights: { 2: 3.6 } }, uses: [{ floor: 1, use: 'shops' }] };
  const areas = (b: Building) => tiersOf(b.ring, { storeys: b.suggestions.storeys }, b.steps).map((t) => [t.from, t.storeys, Math.round(polygonAreaM2(t.ring))]);

  it('keeps a step-back on the same wall when the building turns', () => {
    // East and north walls, so a turn the wrong way round gives another area.
    const b: Building = { ...plain, steps: [{ from: 3, depthM: 3, facingDeg: 90 }, { from: 5, depthM: 2, facingDeg: 0 }, { from: 4, depthM: 1 }] };
    for (const turnDeg of [90, -37, 200]) {
      const moved = moveBuilding(b, { shift: [3, 4], turnDeg, about: plate[0] });
      expect(areas(moved)).toEqual(areas(b));
    }
    expect(moveBuilding(b, { shift: [0, 0], turnDeg: 90, about: plate[0] }).steps!.map((s) => s.facingDeg)).toEqual([0, 270, undefined]);
    expect(moveBuilding(b, { shift: [9, 0], turnDeg: 0, about: plate[0] }).steps).toBe(b.steps);
  });

  it('takes stairs, corridors and locked homes along, so the plan stays the same', () => {
    const plan = (b: Building) => {
      const made = planApartments(b.ring, tiersOf(b.ring, { storeys: 5 }, b.steps), heightsOf(b), b.layout);
      if (made.kind !== 'ok') throw new Error(made.reason);
      return made;
    };
    const first = plan(plain).floors[0];
    const { rows, homes } = first;
    const home = homes[1];
    const row = rows[home.row];
    const b: Building = { ...plain, layout: { cores: [{ at: at(20, 19), lift: true, turn: { liftDeg: 270 } }, { at: at(42, 19), lift: false }], corridors: [at(30, 20)], kept: [[row.at(home.a0 + 0.3), row.at(home.a1 - 0.3)]], mix: { two: 50 } } };
    const summary = (x: Building) => plan(x).floors.map((f) => f.homes.map((h) => [h.kind, Math.round(h.areaM2), !!h.kept]));
    expect(summary(b).flat().some(([, , kept]) => kept)).toBe(true);
    const moved = moveBuilding(b, { shift: [25, -6], turnDeg: 0, about: plate[0] });
    expect(summary(moved)).toEqual(summary(b));
    const turned = moveBuilding(b, { shift: [0, 0], turnDeg: 30, about: plate[0] });
    const spin = moverOf({ shift: [0, 0], turnDeg: 30, about: plate[0] });
    expect(turned.layout).toEqual({ cores: b.layout!.cores!.map((c) => ({ ...c, at: spin(c.at), ...(c.turn ? { turn: { liftDeg: 240 } } : {}) })), corridors: b.layout!.corridors!.map(spin), kept: b.layout!.kept!.map((k) => k.map(spin)), mix: { two: 50 } });
  });
});

describe('several buildings in the design', () => {
  const two = run([{ type: 'copyBuilding', shift: [29, 0] }], one);

  it('has one tool on at a time, and never keeps one in a saved building', () => {
    const on = (d: Design) => (['splitting', 'arranging', 'placing'] as const).filter((k) => closed(d)[k]);
    let d = one;
    for (const [type, tool] of [['startArrange', 'arranging'], ['startPlacing', 'placing'], ['startSplit', 'splitting'], ['startPlacing', 'placing'], ['startArrange', 'arranging']] as const) {
      d = run([{ type }], d);
      expect(on(d)).toEqual([tool]);
    }
    expect(buildingsOf(d.sketch)[0]).not.toHaveProperty('arranging');
  });

  it('copies floor heights, uses, step-backs and the layout, each building then its own', () => {
    const rich = run([{ type: 'setOwnHeight', floor: 2, value: 3.6 }, { type: 'setUse', floor: 1, use: 'shops' }, { type: 'setSteps', steps: [{ from: 3, depthM: 2 }] }, { type: 'setMix', mix: { mix: { two: 40 } } }], one);
    const both = run([{ type: 'copyBuilding', shift: [29, 0] }, { type: 'endPlacing' }, { type: 'setUse', floor: 1, use: 'apartments' }, { type: 'setMix', mix: {} }], rich);
    const [a, b] = buildingsOf(both.sketch);
    expect(a).toMatchObject({ uses: [{ floor: 1, use: 'shops' }], layout: { mix: { two: 40 } } });
    expect(b).toMatchObject({ steps: [{ from: 3, depthM: 2 }], suggestions: { ownHeights: { 2: 3.6 } } });
    expect(b.uses ?? b.layout).toBeUndefined();
  });

  it('copies the building, picks the copy ready to move, and undoes in one step', () => {
    expect(buildingsOf(two.sketch).map((b) => corner(b.ring))).toEqual([[10, 10], [39, 10]]);
    expect(slotOf(two.sketch)).toBe(1);
    expect(closed(two).placing).toBe(true);
    expect(buildingsOf(run([{ type: 'undo' }], two).sketch)).toHaveLength(1);
  });

  it('edits only the picked building; picking is not an undo step and numbers stay put', () => {
    const edited = run([{ type: 'endPlacing' }, { type: 'selectBuilding', index: 0 }, { type: 'setStoreys', value: 7 }, { type: 'selectBuilding', index: 1 }], two);
    expect(buildingsOf(edited.sketch).map((b) => b.suggestions.storeys)).toEqual([7, 4]);
    expect(edited.past).toHaveLength(two.past.length + 1);
    expect(buildingsOf(run([{ type: 'undo' }], edited).sketch).map((b) => b.suggestions.storeys)).toEqual([4, 4]);
  });

  it('draws another one beside the first, with its own type, and goes back without drawing', () => {
    const drawing = run([{ type: 'addBuilding' }], one);
    expect(drawing.sketch.kind).toBe('idle');
    const both = run([{ type: 'openTypePicker' }, { type: 'chooseType', id: 'house' }, ...draw(box(50, 30, 10, 10))], drawing);
    expect(buildingsOf(both.sketch).map((b) => b.buildingType)).toEqual(['multi-storey-apartment', 'house']);
    expect(buildingsOf(run([{ type: 'selectBuilding', index: 0 }], drawing).sketch)).toHaveLength(1);
  });

  it('keeps the others through Redraw, a cancelled stroke and Remove', () => {
    expect(buildingsOf(run([{ type: 'redraw' }], two).sketch)).toHaveLength(1);
    const stroke = run([{ type: 'redraw' }, { type: 'setMode', mode: 'freehand' }, { type: 'strokeStart', point: at(1, 1) }, { type: 'cancel' }], two);
    expect(buildingsOf(stroke.sketch)).toHaveLength(1);
    const removed = run([{ type: 'removeBuilding' }], two);
    expect(corner(closed(removed).ring)).toEqual([10, 10]);
    expect(run([{ type: 'removeBuilding' }], removed).sketch.kind).toBe('idle');
  });

  it('drags as one undo step, and cancel puts it back', () => {
    const drag: DesignAction[] = [{ type: 'dragStart', kind: 'move', point: at(45, 15) }, { type: 'dragMove', point: at(47, 20), parcel: lot }, { type: 'dragMove', point: at(50, 25), parcel: lot }];
    const moved = run([...drag, { type: 'dragEnd' }], two);
    expect(corner(closed(moved).ring)).toEqual([44, 20]);
    expect(moved.past).toHaveLength(two.past.length + 1);
    expect(closed(run([{ type: 'undo' }], moved)).placing).toBe(true);
    expect(closed(run([...drag, { type: 'dragCancel' }], two)).ring).toBe(closed(two).ring);
    expect(run([drag[0], { type: 'dragEnd' }], two).past).toHaveLength(two.past.length);
  });

  it('turns past half a turn without spinning back', () => {
    const c = [49, 16];
    const round = (deg: number) => at(c[0] + 20 * Math.cos((deg * Math.PI) / 180), c[1] + 20 * Math.sin((deg * Math.PI) / 180));
    const turned = run([{ type: 'dragStart', kind: 'turn', point: round(0) }, ...[60, 120, 170, 200].map((d): DesignAction => ({ type: 'dragMove', point: round(d), parcel: null }))], two);
    expect(closed(turned).drag!.turnDeg).toBeCloseTo(200, 0);
  });

  it('stops a pulled wall at the next building', () => {
    const wall = [0, 1, 2, 3].map((edge) => run([{ type: 'endPlacing' }, { type: 'selectBuilding', index: 0 }, { type: 'pullStart', edge, point: at(30, 15) }, { type: 'pullMove', point: at(45, 15), parcel: lot }], two));
    const held = wall.map(closed).filter((s) => s.pull?.clamped === 'building');
    expect(held).toHaveLength(1);
    expect(gapBetween(held[0].ring, held[0].others![0].ring).m).toBeCloseTo(0.02, 2);
  });
});

describe('housing standards with several buildings', () => {
  const edges = parcelEdges(lot, [parcelRect(0, 60, 100, 90), parcelRect(-30, 0, 0, 60), parcelRect(100, 0, 130, 60)]);
  const ring = box(10, 10, 40, 40);
  const check = (others: { ring: Position[]; footprintM2: number }[], storeys = 5) =>
    checkStandards({ kind: 'apartments', zones: ['RGZ1'], parcel: lot, edges, blocks: [{ ring, storeys, heights: 3 }], outline: ring, footprintM2: 1600, within: true, others });
  const find = (id: string, others: { ring: Position[]; footprintM2: number }[], storeys?: number) => {
    const r = check(others, storeys);
    return r.state === 'checked' ? r.checks.find((c) => c.id === id) : undefined;
  };

  it('adds up site coverage over all of them', () => {
    expect(find('coverage', [])).toMatchObject({ status: 'meets', detail: expect.stringContaining('27%') });
    expect(find('coverage', [{ ring: box(55, 5, 40, 50), footprintM2: 2700 }])).toMatchObject({ status: 'over', detail: expect.stringContaining('72%') });
  });

  it('checks 9 m between buildings for 4 to 6 storeys only, and asks for a look when closer', () => {
    expect(find('apart', [{ ring: box(59, 10), footprintM2: 240 }])?.status).toBe('meets');
    expect(find('apart', [{ ring: box(55, 10), footprintM2: 240 }])?.status).toBe('check');
    expect(find('apart', [{ ring: box(55, 10), footprintM2: 240 }], 3)).toBeUndefined();
    expect(find('apart', [])).toBeUndefined();
  });

  it('leaves room for the others when Fit cuts the coverage', () => {
    const wide = box(6, 6, 60, 45);
    const others = [{ ring: box(75, 6, 20, 45), footprintM2: 1800 }];
    const fit = fitToStandards({ ring: wide, storeys: 5 }, { kind: 'apartments', zones: ['RGZ1'], parcel: lot, edges, heights: 2.7, trim: false, others });
    expect(fit?.kind).toBe('fit');
    if (fit?.kind === 'fit') expect(polygonAreaM2(fit.form.ring) + 1800).toBeLessThanOrEqual(0.7 * 6000 + 1);
  });
});
