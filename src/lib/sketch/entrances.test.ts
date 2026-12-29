import { describe, expect, it } from 'vitest';
import type { Position } from '../geo';
import { planApartments, type FloorPlan } from './apartments';
import { apartmentStats } from './apartmentStats';
import { designReducer, initialDesign, type Design, type DesignAction } from './design';
import { entranceAt, flipped, openEntrances, withEndsOpen, withOneMore } from './entrances';
import { insideRing } from './clip';
import { polygonAreaM2 } from './measure';
import { localProjector, type Metres } from './projection';
import { ORIGIN, at, parcelRect, ringAt } from './testGeo';
import { parcelEdges, streetFacingDeg } from './streetEdge';

const { project } = localProjector(ORIGIN);
function planOf(pts: Metres[], storeys = 4) {
  const ring = ringAt(pts);
  const plan = planApartments(ring, [{ path: '', ring, storeys }], 3);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return plan;
}
const BAR: Metres[] = [[0, 0], [40, 0], [40, 18], [0, 18]];
const ELL: Metres[] = [[0, 0], [45, 0], [45, 17], [17, 17], [17, 40], [0, 40]];
const names = (plan: ReturnType<typeof planOf>, chosen?: Position[], street: number | null = null) => openEntrances(plan, chosen, street).entrances.map((e) => e.name);

describe('entrances', () => {
  const bar = planOf(BAR);

  it('starts at the end or side that faces the street', () => {
    expect(names(bar, undefined, 90)).toEqual(['East end']);
    expect(names(bar, undefined, 270)).toEqual(['West end']);
    expect(names(bar, undefined, 180)).toEqual(['South side']);
    expect(openEntrances(bar, undefined, 180).entrances[0].street).toBe(true);
  });

  it('flips an end to the far end and a side to the opposite side', () => {
    const flip = (street: number) => names(bar, flipped(bar, openEntrances(bar, undefined, street).entrances, 0)!);
    expect(flip(90)).toEqual(['West end']);
    expect(flip(180)).toEqual(['North side']);
  });

  it('opens both ends, in place of its own pick but beside one the person placed', () => {
    const own = openEntrances(bar, undefined, 180).entrances;
    const both = withEndsOpen(bar, own, false)!;
    expect(names(bar, both).sort()).toEqual(['East end', 'West end']);
    expect(withEndsOpen(bar, openEntrances(bar, both, 180).entrances, true)).toBeNull();
    expect(withEndsOpen(bar, own, true)).toHaveLength(3);
    const ell = planOf(ELL);
    expect(names(ell, withEndsOpen(ell, openEntrances(ell, undefined, null).entrances, false)!).sort()).toEqual(['East end', 'North end']);
  });

  it('adds one more somewhere new', () => {
    const { entrances } = openEntrances(bar, undefined, 90);
    expect(names(bar, withOneMore(bar, entrances)!)).toEqual(['East end', expect.not.stringMatching('East end')]);
  });

  it('lands on the nearest wall when dropped, clear of the stairs', () => {
    expect(entranceAt(bar, at(-4, 3), null)?.name).toBe('West end');
    for (let x = 2; x < 40; x += 3) {
      const e = entranceAt(bar, at(x, -5), null)!;
      expect(e.name).toBe('South side');
      const [ground] = openEntrances(bar, [e.door], null).floors;
      const lobby = ground.lobbies[0].map(project);
      const centre: Metres = [(lobby[0][0] + lobby[2][0]) / 2, (lobby[0][1] + lobby[2][1]) / 2];
      expect(ground.cores.some((c) => insideRing(centre, c.ring.map(project)))).toBe(false);
      const parts = [...ground.homes.map((h) => h.ring), ...ground.corridors, ...ground.lobbies, ...ground.cores.map((c) => c.ring), ...ground.spare.map((s) => s.ring)];
      expect(parts.reduce((sum, r) => sum + polygonAreaM2(r), 0)).toBeCloseTo(720, 0);
    }
  });

  it('gives the ground floor its own plan only when a lobby cuts through it', () => {
    const ranges = (street: number) => openEntrances(bar, undefined, street).floors.map((f) => [f.from, f.to]);
    expect(ranges(90)).toEqual([[1, 4]]);
    expect(ranges(180)).toEqual([[1, 1], [2, 4]]);
    expect(openEntrances(planOf(BAR, 1), undefined, 180).floors.map((f) => [f.from, f.to])).toEqual([[1, 1]]);
  });

  it('needs no lobby where the corridor already runs along the wall', () => {
    const thin = planOf([[0, 0], [40, 0], [40, 10], [0, 10]]);
    const { floors, entrances } = openEntrances(thin, undefined, 180);
    expect(entrances[0].name).toBe('South side');
    expect(floors).toHaveLength(1);
  });

  it('can be undone', () => {
    const ring = ringAt(BAR);
    const start: Design = { ...initialDesign, sketch: { kind: 'idle', buildingType: 'multi-storey-apartment', mode: 'freehand' }, settled: { kind: 'idle', buildingType: 'multi-storey-apartment', mode: 'freehand' } };
    const built = [{ type: 'strokeStart' as const, point: ring[0] }, { type: 'strokeEnd' as const, outline: { ring, curved: false } }].reduce(designReducer, start);
    const moved = designReducer(built, { type: 'setEntrances', entrances: [at(0, 9)] });
    expect(moved.sketch).toMatchObject({ entrances: [at(0, 9)] });
    expect(designReducer(moved, { type: 'undo' }).sketch).not.toHaveProperty('entrances');
  });
});

describe('streetFacingDeg', () => {
  it('is the way the free boundary faces, or null when none stands out', () => {
    const lot = parcelRect(0, 0, 40, 30);
    const around = [parcelRect(-20, 0, 0, 30), parcelRect(40, 0, 60, 30), parcelRect(0, 30, 40, 60)];
    expect(streetFacingDeg(parcelEdges(lot, around))).toBeCloseTo(180, 0);
    expect(streetFacingDeg(parcelEdges(lot, []))).toBeNull();
  });
});

describe('ground floor uses', () => {
  const area = (f: ReturnType<typeof openEntrances>['floors'][number]) =>
    [...f.homes.map((h) => h.ring), ...f.premises.map((p) => p.ring), ...f.corridors, ...f.lobbies, ...f.cores.map((c) => c.ring), ...f.spare.map((s) => s.ring)].reduce((sum, r) => sum + polygonAreaM2(r), 0);
  const ranges = (o: ReturnType<typeof openEntrances>) => o.floors.map((f) => [f.from, f.to, f.uses]);

  it.each([['bar', BAR, 720], ['L', ELL, 45 * 17 + 17 * 23]] as const)('puts shops under the apartments of a %s, with no gaps', (_, pts, m2) => {
    const plan = planOf([...pts]);
    const plain = openEntrances(plan, undefined, 180);
    const opened = openEntrances(plan, undefined, 180, [{ floor: 1, use: 'shops' }]);
    expect(ranges(opened)).toEqual([[1, 1, ['shops']], [2, 4, ['apartments']]]);
    const [ground, above] = opened.floors;
    expect(ground.homes).toHaveLength(0);
    expect(ground.premises.length).toBeGreaterThan(3);
    for (const p of ground.premises) expect([p.kind, p.frontageM >= 5, p.areaM2 >= 39, p.facingDeg.length > 0]).toEqual(['shop', true, true, true]);
    expect(area(ground)).toBeCloseTo(m2, 0);
    // Stairs and lifts still run straight down, and nothing above changes.
    expect(ground.cores).toEqual(above.cores);
    const unnumbered = (f: FloorPlan) => f.homes.map(({ number: _, ...home }) => home);
    expect(unnumbered(above)).toEqual(unnumbered(plain.floors[plain.floors.length - 1]));
    const numbers = opened.floors.flatMap((f) => [...f.homes, ...f.premises].map((u) => u.number));
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('puts two-storey townhouses on the bottom two floors, each counted once', () => {
    const opened = openEntrances(planOf(BAR), undefined, 180, [{ floor: 1, use: 'townhouses' }]);
    expect(ranges(opened)).toEqual([[1, 2, ['townhouses']], [3, 4, ['apartments']]]);
    const [ground] = opened.floors;
    expect(area(ground)).toBeCloseTo(720, 0);
    expect(apartmentStats(opened.floors).townhouses).toBe(ground.premises.length);
    for (const p of ground.premises) {
      expect(p.areaM2).toBeCloseTo(2 * polygonAreaM2(p.ring), 0);
      expect(p.areaM2).toBeGreaterThan(78);
      expect(p.frontageM).toBeGreaterThanOrEqual(6.6 - 1e-6);
    }
    expect(apartmentStats(opened.floors).efficiency).toBeLessThan(1);
  });

  it('says why and keeps apartments when the building is too low', () => {
    const opened = openEntrances(planOf(BAR, 2), undefined, 90, [{ floor: 1, use: 'townhouses' }]);
    expect(opened.useProblem).toMatch(/storeys/);
    expect(opened.floors.map((f) => f.uses)).toEqual([['apartments']]);
    expect(openEntrances(planOf(BAR, 3), undefined, 90, [{ floor: 1, use: 'townhouses' }]).useProblem).toBeNull();
  });

  it('can be undone', () => {
    const idle = { kind: 'idle', buildingType: 'multi-storey-apartment', mode: 'freehand' } as const;
    const ring = ringAt(BAR);
    const actions: DesignAction[] = [{ type: 'strokeStart', point: ring[0] }, { type: 'strokeEnd', outline: { ring, curved: false } }, { type: 'setUse', floor: 1, use: 'shops' }];
    const used = actions.reduce(designReducer, { ...initialDesign, sketch: idle, settled: idle });
    expect(used.sketch).toMatchObject({ uses: [{ floor: 1, use: 'shops' }] });
    expect(designReducer(used, { type: 'undo' }).sketch).not.toHaveProperty('uses');
  });
});
