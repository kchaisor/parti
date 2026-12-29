import { describe, expect, it } from 'vitest';
import { roofDrawing } from '../../map/mass';
import { matrixFrom, roofBuffers } from '../../map/roofLayer';
import { builtTiers, hideCores, reachM } from '../../useOthers';
import type { Position } from '../geo';
import { planApartments } from './apartments';
import { axoOf } from './axo';
import { signedAreaM } from './clip';
import { coreHeads } from './coreHeads';
import { designReducer, initialDesign, type DesignAction } from './design';
import { checkForm, fitToStandards, type FitLot } from './fitStandards';
import { defaultSuggestions } from './mass';
import { moveBuilding } from './placing';
import { localProjector, type Metres } from './projection';
import { comingThrough, partsIn } from './roofCuts';
import { facingOf, hidingRiseM, roofShape, type RoofPoint, type RoofRule } from './roofs';
import { readDesign } from './savedBuilding';
import { castShadow } from './shadow';
import { sketchReducer, type Closed } from './state';
import { parcelEdges } from './streetEdge';
import { ORIGIN, at, parcelRect, ringAt } from './testGeo';
import { rng } from './testShapes';

const { project } = localProjector(ORIGIN);
const rect = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const gable: RoofRule = { form: 'gable', pitchDeg: 45 };
const parcel = parcelRect(-20, -20, 60, 60);
const cut = { cut: [at(20, 0), at(20, 16)] as [Position, Position], left: { storeys: 3 }, right: { storeys: 5 } };
const closed = (more: Partial<Closed> = {}): Closed => ({ kind: 'closed', buildingType: 'multi-storey-apartment', mode: 'polyline', ring: ringAt(rect(0, 0, 40, 16)), confirmed: true, suggestions: defaultSuggestions(5), ...more });
const act = (s: Closed, action: Parameters<typeof sketchReducer>[1]) => sketchReducer(s, action) as Closed;

describe('the roof as part of a building', () => {
  it('slopes only over the top of each block, and never over a trimmed outline', () => {
    const s = closed({ steps: [{ from: 4, depthM: 2 }], roofs: [gable] });
    expect(builtTiers(s, parcel).map((t) => [t.storeys, !!t.roof])).toEqual([[3, false], [5, true]]);
    const trimmed = closed({ roofs: [gable], suggestions: { ...defaultSuggestions(5), trim: true } });
    expect(builtTiers(trimmed, parcelRect(5, -20, 60, 60))[0].roof).toBeUndefined();
  });

  it('counts the ridge in the height', () => {
    const s = closed({ roofs: [gable], suggestions: { ...defaultSuggestions(5), floorHeightM: 3 } });
    expect(reachM(builtTiers(s, parcel), 3)).toBeCloseTo(15 + 8, 2);
  });

  it('is chosen for the building or a block, and joining the blocks keeps the one for the building', () => {
    const one = act(closed({ split: cut }), { type: 'setRoof', rule: gable });
    const two = act(one, { type: 'setRoof', rule: { form: 'faceted', pitchDeg: 20, block: 'L' } });
    expect(two.roofs).toHaveLength(2);
    expect(act(two, { type: 'joinBlocks' }).roofs).toEqual([gable]);
    expect(act(one, { type: 'setRoof', rule: { form: 'flat', pitchDeg: 0 } })).not.toHaveProperty('roofs');
    expect(act(one, { type: 'setRoof', rule: { form: 'gable', pitchDeg: 80 } })).toBe(one);
    expect(act(two, { type: 'setPitch', block: 'L', pitchDeg: 35 }).roofs).toContainEqual({ form: 'faceted', pitchDeg: 35, block: 'L' });
  });

  it('stays with the ground it covers when the building is cut another way', () => {
    const s = closed({ split: cut, roofs: [gable, { form: 'hip', pitchDeg: 20, block: 'R' }] });
    const swapped = act(s, { type: 'autoSplit', split: { cut: [at(20, 16), at(20, 0)], left: { storeys: 1 }, right: { storeys: 1 } } });
    const roofs = builtTiers(swapped, parcel).map((t) => [t.storeys, t.roof!.riseM.toFixed(1)]);
    const before = builtTiers(s, parcel).map((t) => [t.storeys, t.roof!.riseM.toFixed(1)]);
    expect(roofs.sort()).toEqual(before.sort());
    expect(act(closed({ roofs: [gable] }), { type: 'autoSplit', split: cut }).roofs).toEqual([gable]);
  });

  it('turns with the building, opens again after saving, and types as one undo', () => {
    const s = closed({ roofs: [{ ...gable, facingDeg: 10 }] });
    expect(moveBuilding(s, { shift: [0, 0], turnDeg: 30, about: ORIGIN }).roofs![0].facingDeg).toBeCloseTo(340, 6);
    expect(readDesign(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(readDesign({ ...s, roofs: [{ form: 'dome', pitchDeg: 20 }] })).toBeNull();
    expect(readDesign({ ...s, roofs: [{ form: 'gable', pitchDeg: 90 }] })).toBeNull();
    const steps: DesignAction[] = [{ type: 'setRoof', rule: gable }, { type: 'setPitch', pitchDeg: 3 }, { type: 'setPitch', pitchDeg: 30 }];
    const start = { ...initialDesign, sketch: closed(), settled: closed() };
    const done = steps.reduce(designReducer, start);
    expect((designReducer(done, { type: 'undo' }).sketch as Closed).roofs).toEqual([gable]);
  });
});

describe('a faceted roof over stairs and lifts', () => {
  const areaOf = (points: RoofPoint[]) => signedAreaM(points.map((p) => project(p.at)));

  it('hides them wherever they stand, and still covers the outline once', () => {
    const rand = rng(5);
    const outlines: Metres[][] = [rect(0, 0, 40, 16), rect(0, 0, 12, 9), [[0, 0], [40, 0], [40, 12], [14, 12], [14, 36], [0, 36]]];
    for (const outline of outlines)
      for (let k = 0; k < 25; k++) {
        const rule: RoofRule = { form: 'faceted', pitchDeg: 2 + rand() * 50 };
        const cores = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => {
          const [w, d] = [2 + rand() * 6, 2 + rand() * 5];
          const [x, y] = [Math.max(0, rand() * 1.2 - 0.1) * (12 - w), Math.max(0, rand() * 1.2 - 0.1) * (9 - d)];
          const far = outline[1][0] > 12 && rand() > 0.5 ? 28 : 0;
          return { ring: ringAt(rect(x + far, y, x + far + w, y + d)), topM: 2.7 };
        });
        const plain = roofShape(ringAt(outline), rule)!;
        const roof = roofShape(ringAt(outline), rule, ringAt(outline), cores)!;
        for (const c of cores) expect(comingThrough(roof, c.ring, c.topM)).toEqual({ lids: [], walls: [] });
        expect(roof.faces.reduce((sum, f) => sum + areaOf(f), 0)).toBeCloseTo(Math.abs(signedAreaM(outline)), 1);
        expect(roof.riseM).toBeLessThanOrEqual(Math.max(plain.riseM, hidingRiseM(rule, 2.7)) + 1e-6);
      }
  });

  it('works on a laid out building, block by block, and leaves other forms alone', () => {
    const coresShown = (form: RoofRule['form'], pitchDeg = 20) => {
      const s = closed({ ring: ringAt(rect(0, 0, 50, 18)), suggestions: { ...defaultSuggestions(5), floorHeightM: 3 }, roofs: [{ form, pitchDeg }] });
      const plain = builtTiers(s, null);
      const plan = planApartments(s.ring, plain, 3);
      if (plan.kind !== 'ok') throw new Error(plan.reason);
      const heads = coreHeads(plan.floors, plain, 3);
      expect(heads.length).toBeGreaterThan(0);
      const [tier] = hideCores(plain, heads, s);
      return heads.filter((h) => comingThrough(tier.roof!, h.ring, 2.7).lids.length).length;
    };
    expect(coresShown('faceted')).toBe(0);
    expect(coresShown('skillion', 8)).toBeGreaterThan(0);
  });
});

describe('the shadow of a sloped roof', () => {
  it('matches a brute-force check, point by point', () => {
    const rand = rng(11);
    const ring = ringAt(rect(0, 0, 24, 12));
    for (const form of ['skillion', 'gable', 'sawtooth', 'faceted'] as const)
      for (let k = 0; k < 4; k++) {
        const roof = roofShape(ring, { form, pitchDeg: 20 + rand() * 30 })!;
        const slopes = roof.faces.map((f) => f.map((p) => ({ at: p.at, heightM: 6 + p.up })));
        const sun = { azimuthDeg: rand() * 360, altitudeDeg: 20 + rand() * 30 };
        const pieces = castShadow([{ rings: [ring], heightM: 6, slopes }], sun)!.pieces.map((p) => p.map(project));
        const toSun: Metres = [Math.sin((sun.azimuthDeg * Math.PI) / 180), Math.cos((sun.azimuthDeg * Math.PI) / 180)];
        const climb = Math.tan((sun.altitudeDeg * Math.PI) / 180);
        const planes = slopes.map((f) => ({ ring: f.map((p) => project(p.at)), f }));
        const within = (p: Metres, r: Metres[]) => r.every((a, i) => signedAreaM([a, r[(i + 1) % r.length], p]) >= -1e-9);
        const roofAt = (p: Metres) => {
          if (p[0] < 0 || p[0] > 24 || p[1] < 0 || p[1] > 12) return -1;
          const on = planes.find((q) => within(p, q.ring));
          if (!on) return -1;
          for (let i = 1; i + 1 < on.ring.length; i++) {
            const tri = [on.ring[0], on.ring[i], on.ring[i + 1]];
            const area = signedAreaM(tri);
            if (area < 1e-6 || !within(p, tri)) continue;
            const [a, b] = [signedAreaM([p, tri[1], tri[2]]) / area, signedAreaM([tri[0], p, tri[2]]) / area];
            return a * on.f[0].heightM + b * on.f[i].heightM + (1 - a - b) * on.f[i + 1].heightM;
          }
          return -1;
        };
        const tallest = 6 + roof.riseM;
        let wrong = 0;
        for (let i = 0; i < 250; i++) {
          const p: Metres = [rand() * 90 - 33, rand() * 90 - 39];
          let dark = false;
          for (let d = 0; d * climb < tallest && !dark; d += 0.05) dark = roofAt([p[0] + toSun[0] * d, p[1] + toSun[1] * d]) > d * climb;
          const inside = pieces.some((r) => Math.abs(signedAreaM(r)) > 1e-9 && (within(p, r) || within(p, [...r].reverse())));
          if (dark !== inside) wrong++;
        }
        // Points on the very edge can go either way.
        expect(wrong).toBeLessThanOrEqual(3);
      }
  });
});

describe('the standards with a sloped roof', () => {
  const lot = parcelRect(0, 0, 20, 40);
  const fitLot = (roofs: RoofRule[]): FitLot => ({ kind: 'townhouses', zones: ['GRZ'], parcel: lot, edges: parcelEdges(lot, [parcelRect(-20, 0, 0, 40), parcelRect(20, 0, 40, 40), parcelRect(0, 40, 20, 80)]), heights: 3, trim: false, roofs });
  const checkOf = (roofs: RoofRule[], id: string, form = { ring: ringAt(rect(3, 9, 17, 30)), storeys: 3 }) => {
    const r = checkForm(form, fitLot(roofs));
    return r.state === 'checked' ? r.checks.find((c) => c.id === id)! : null;
  };
  it('measures the height to the ridge, and Fit takes floors off to suit', () => {
    expect(checkOf([], 'height')?.status).toBe('meets');
    expect(checkOf([gable], 'height')).toMatchObject({ status: 'over', detail: expect.stringContaining('16.0 m') });
    const plan = fitToStandards({ ring: ringAt(rect(3, 9, 17, 30)), storeys: 3 }, fitLot([gable]));
    expect(plan).toMatchObject({ kind: 'fit', form: { storeys: 1 } });
  });

  it('has Fit leave room for a faceted roof to go over the stairs and lifts', () => {
    const start = { ring: ringAt(rect(3, 9, 17, 30)), storeys: 3 };
    const low: RoofRule = { form: 'faceted', pitchDeg: 5 };
    expect(fitToStandards(start, fitLot([low]))).toBeNull();
    expect(fitToStandards(start, { ...fitLot([low]), coreRiseM: 2.7 })).toMatchObject({ kind: 'fit', form: { storeys: 2 } });
  });

  it('asks for a check by hand when only a gable wall is too close', () => {
    const near = { ring: ringAt(rect(3, 9, 17, 36)), storeys: 3 };
    expect(checkOf([], 'sides', near)?.status).toBe('meets');
    expect(checkOf([{ form: 'gable', pitchDeg: 30 }], 'sides', near)).toMatchObject({ status: 'check', detail: expect.stringContaining('to the eaves') });
    expect(checkOf([{ form: 'hip', pitchDeg: 30 }], 'sides', near)?.status).toBe('meets');
  });
});

describe('drawing the roof', () => {
  const shape = roofShape(ringAt(rect(0, 0, 40, 16)), gable)!;
  const areaOf = (points: RoofPoint[]) => signedAreaM(points.map((p) => project(p.at)));

  it('lets a core show only where it is higher than the roof', () => {
    const lid = (core: Metres[], topM: number) => comingThrough(shape, ringAt(core), topM).lids.map(areaOf).reduce((a, b) => a + b, 0);
    expect(lid(rect(10, 0, 14, 4), 5)).toBeCloseTo(16, 2);
    // The roof passes 3 m up at 3 m in from the wall.
    expect(lid(rect(10, 0, 14, 4), 3)).toBeCloseTo(12, 2);
    expect(comingThrough(shape, ringAt(rect(10, 6, 14, 10)), 2)).toEqual({ lids: [], walls: [] });
  });

  it('cuts a corridor where it runs on into the next block', () => {
    const corridor = ringAt(rect(2, 7, 38, 9));
    const [left, right] = [ringAt(rect(0, 0, 20, 16)), ringAt(rect(20, 0, 40, 16))].map((b) => partsIn(corridor, b));
    expect([left, right].map((p) => p.reduce((sum, r) => sum + Math.abs(signedAreaM(r.map(project))), 0).toFixed(2))).toEqual(['36.00', '36.00']);
    expect(partsIn(ringAt(rect(0, 0, 5, 5)), ringAt(rect(0, 0, 20, 16)))).toEqual([ringAt(rect(0, 0, 5, 5))]);
  });

  it('draws in Compare the slopes that face the viewer, and none from behind', () => {
    const slopes = [...shape.faces, ...shape.walls].map((f) => ({ points: f.map((p) => ({ at: p.at, z: 3 + p.up })), colour: '#ffffff' }));
    const { faces } = axoOf([{ ring: ringAt(rect(0, 0, 40, 16)), solids: [], roof: { slopes, through: [] } }], parcel, 180);
    expect(faces.length).toBeGreaterThan(0);
    expect(faces.length).toBeLessThan(slopes.length);
    for (const f of faces) expect(f.light).toBeGreaterThan(0.7);
  });

  it('draws a flat roof as edges alone, and a picked block outlined', () => {
    const part = { rings: [ringAt(rect(0, 0, 10, 10))], storeys: 2 };
    expect(roofDrawing({ parts: [part], heights: 3 })).toMatchObject({ faces: [], lines: { length: 4 } });
    expect(roofDrawing({ parts: [{ ...part, selected: true }], heights: 3 }).lines).toHaveLength(8);
    const drawn = roofDrawing({ parts: [{ ...part, rings: [ringAt(rect(0, 0, 40, 16))], roof: shape }], heights: 3 });
    expect(Math.max(...drawn.faces.flatMap((f) => f.points.map((p) => p.z)))).toBeCloseTo(6 + 8, 2);
    const buffers = roofBuffers(drawn)!;
    expect([...buffers.faces, ...buffers.lines].every(Number.isFinite)).toBe(true);
    expect(roofBuffers({ faces: [], lines: [] })).toBeNull();
  });

  it('finds which way a face looks even when its corners line up', () => {
    const up = facingOf([[0, 0, 1], [1, 0, 1], [2, 0, 1], [2, 2, 1]]);
    expect(up[2]).toBeCloseTo(1, 9);
    expect(facingOf([[0, 0, 0], [4, 0, 0], [4, 0, 0], [0, 0, 2]])[1]).toBeCloseTo(-1, 9);
  });

  it('moves the map matrix without losing precision', () => {
    const m = Array.from({ length: 16 }, (_, i) => i + 1);
    expect([...matrixFrom(m, [2, 3])].slice(12)).toEqual([13 + 2 + 15, 14 + 4 + 18, 15 + 6 + 21, 16 + 8 + 24]);
  });
});
