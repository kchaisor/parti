import { describe, expect, it } from 'vitest';
import type { PolygonGeometry } from '../geo';
import type { BuildingKind } from './buildingTypes';
import { plateDepthM } from './plateDepth';
import type { Metres } from './projection';
import { checkStandards, standardsSummary, type StandardsInput } from './standardChecks';
import { SIDE_SETBACKS, baseZone, codeFor } from './standards';
import { parcelEdges } from './streetEdge';
import { parcelRect, ringAt } from './testGeo';

// A 20 × 40 m lot with its street to the south, so the rear boundary faces north.
const lot = parcelRect(0, 0, 20, 40);
const sides = [parcelRect(-20, 0, 0, 40), parcelRect(20, 0, 40, 40)];
const rear = parcelRect(0, 40, 20, 80);
const front = parcelRect(0, -40, 20, 0);
const box = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const area = (r: Metres[]) => (r.length < 4 ? 0 : (r[1][0] - r[0][0]) * (r[2][1] - r[1][1]));

function check(kind: BuildingKind, zone: string, ring: Metres[], storeys: number, over: Partial<StandardsInput> = {}, neighbours: PolygonGeometry[] = [...sides, rear]) {
  const parcel = over.parcel ?? lot;
  const result = checkStandards({
    kind, zones: [zone], parcel, edges: parcelEdges(parcel, neighbours),
    blocks: [{ ring: ringAt(ring), storeys, heights: 3 }], outline: ringAt(ring), footprintM2: area(ring), within: true, ...over,
  });
  const byId = Object.fromEntries((result.state === 'no-zone' ? [] : result.checks).map((c) => [c.id, c]));
  return { result, byId };
}

describe('which code applies', () => {
  it('follows building type, storeys and zone', () => {
    const clause = (...a: Parameters<typeof codeFor>) => codeFor(...a)?.clause ?? null;
    expect(clause('apartments', 3, 'GRZ', 800)).toBe('55');
    expect(clause('apartments', 4, 'HCTZ', 800)).toBe('57');
    expect(clause('apartments', 4, 'GRZ', 800)).toBeNull();
    expect(clause('apartments', 7, 'RGZ', 800)).toBe('58');
    expect(clause('apartments', 3, 'C1Z', 800)).toBe('58');
    expect(clause('townhouses', 7, 'RGZ', 800)).toBeNull();
    expect(clause('townhouses', 3, 'C1Z', 800)).toBeNull();
    expect(clause('house', 2, 'NRZ', 250)).toBe('54');
    expect(codeFor('house', 2, 'NRZ', 300)?.name).toContain('Building Regulations');
  });

  it('drops a schedule number but keeps the digit in C1Z', () => {
    expect(['GRZ1', 'HCTZ2', 'C1Z', 'C1Z3', 'TZ'].map(baseZone)).toEqual(['GRZ', 'HCTZ', 'C1Z', 'C1Z', 'TZ']);
  });
});

describe('side and rear figures', () => {
  it('match the formula at known heights', () => {
    const [formula, flat] = SIDE_SETBACKS['55'];
    expect(formula.needM(3, false)).toBeCloseTo(1);
    expect(formula.needM(6, false)).toBeCloseTo(1.72);
    expect(formula.needM(6.9, false)).toBeCloseTo(1.99);
    expect(formula.needM(9, false)).toBeCloseTo(4.09);
    expect([flat.needM(11, false), flat.needM(11.1, false), flat.needM(11, true), flat.needM(11.1, true)]).toEqual([3, 4.5, 6, 9]);
    const [mid] = SIDE_SETBACKS['57'];
    expect([mid.needM(18, false), mid.needM(13.5, true), mid.needM(13.6, true)]).toEqual([4.5, 6, 12]);
  });
});

describe('parcelEdges', () => {
  it('knows which way each edge faces, whichever way the ring runs', () => {
    const reversed: PolygonGeometry = { type: 'Polygon', coordinates: [[...(lot.coordinates as number[][][])[0]].reverse()] };
    for (const parcel of [lot, reversed]) {
      const free = parcelEdges(parcel, [...sides, rear]).filter((e) => e.street);
      expect(free).toHaveLength(1);
      expect(free[0].facingDeg).toBeCloseTo(180, 3);
    }
  });
});

describe('checkStandards', () => {
  it('asks for a check by hand when only the stairs and lifts pass the height limit', () => {
    const height = (storeys: number, coreTopM?: number) => check('apartments', 'GRZ', box(5, 10, 15, 25), storeys, { coreTopM }).byId.height;
    expect(height(3, 11.7)).toMatchObject({ status: 'check', detail: expect.stringContaining('rise to about 11.7 m, over the 11.0 m limit') });
    expect(height(3, 10.9).status).toBe('meets');
    expect(height(3).status).toBe('meets');
    expect(height(5, 17.7).status).toBe('over');
  });

  it('passes a two-storey townhouse block that sits well inside the lot', () => {
    const { result, byId } = check('townhouses', 'GRZ1', box(3, 6, 17, 30), 2);
    expect(result).toMatchObject({ state: 'checked', code: { clause: '55' } });
    expect(Object.values(byId).map((c) => c.status)).toEqual(['meets', 'meets', 'meets', 'meets', 'meets']);
    expect(standardsSummary(result)).toBe('Meets the figures Parti can check.');
  });

  it('caps storeys by zone, and says so even where no code covers the building', () => {
    const { result, byId } = check('apartments', 'GRZ1', box(5, 6, 15, 30), 4);
    expect(result.state).toBe('no-code');
    expect(byId.height).toMatchObject({ status: 'over' });
    expect(standardsSummary(result)).toBe('Parti has no code for 4-storey apartments in GRZ. Misses: height.');
  });

  it("leaves a height that depends on the zone's schedule to be checked by hand", () => {
    expect(check('apartments', 'HCTZ', box(6, 6, 14, 30), 3).byId.height.status).toBe('meets');
    expect(check('apartments', 'HCTZ', box(6, 6, 14, 30), 4).byId.height.status).toBe('check');
    expect(check('apartments', 'HCTZ', box(6, 6, 14, 30), 5).byId.height.status).toBe('over');
    expect(check('apartments', 'RGZ', box(6, 6, 14, 30), 5).byId.height.status).toBe('check');
  });

  it('allows a metre more only as something to check, for sloping land', () => {
    const at = (floorHeightM: number) => check('house', 'NRZ', box(5, 6, 15, 30), 2, { blocks: [{ ring: ringAt(box(5, 6, 15, 30)), storeys: 2, heights: floorHeightM }] }).byId.height.status;
    expect([at(4.5), at(4.9), at(5.1)]).toEqual(['meets', 'check', 'over']);
  });

  it('needs a taller building further from the side, by whichever option is easier', () => {
    expect(check('townhouses', 'GRZ', box(2, 6, 18, 30), 2).byId.sides.status).toBe('meets');
    expect(check('townhouses', 'GRZ', box(2, 6, 18, 30), 3).byId.sides).toMatchObject({ status: 'over', detail: '2.0 m at the tightest boundary. It needs 3.0 m at this height.' });
    expect(check('townhouses', 'GRZ', box(3, 6, 17, 30), 3).byId.sides.status).toBe('meets');
    // A house has no flat option.
    expect(check('house', 'GRZ', box(3, 6, 17, 30), 3).byId.sides).toMatchObject({ status: 'over', detail: '3.0 m at the tightest boundary. It needs 4.1 m at this height.' });
  });

  it('asks for more from a boundary to the south', () => {
    const streetNorth = [...sides, front];
    expect(check('apartments', 'RGZ', box(5, 5, 15, 30), 4, {}, streetNorth).byId.sides).toMatchObject({ status: 'over', detail: '5.0 m at the tightest boundary. It needs 6.0 m at this height.' });
    expect(check('apartments', 'RGZ', box(5, 6, 15, 30), 4, {}, streetNorth).byId.sides.status).toBe('meets');
  });

  it('allows a low, short wall on the boundary but not a tall or long one', () => {
    expect(check('house', 'GRZ', box(0.02, 6, 10, 20), 1).byId.sides.status).toBe('meets');
    expect(check('house', 'GRZ', box(0.02, 6, 10, 20), 2).byId.sides).toMatchObject({ status: 'over', detail: 'A wall on the boundary is 6.0 m high. It can be 3.6 m there.' });
    expect(check('house', 'GRZ', box(0.02, 6, 10, 30), 1).byId.sides.detail).toContain('24.0 m of wall is on one boundary. It can be 17.5 m');
  });

  it("only passes a street setback it can be sure of without the neighbours' front walls", () => {
    expect(check('house', 'GRZ', box(5, 6, 15, 30), 1).byId.street.status).toBe('meets');
    expect(check('house', 'GRZ', box(5, 4, 15, 30), 1).byId.street.status).toBe('check');
    expect(check('apartments', 'RGZ', box(5, 4.5, 15, 30), 4).byId.street.status).toBe('meets');
    expect(check('apartments', 'RGZ', box(5, 4, 15, 30), 4).byId.street.status).toBe('over');
    const corner = [sides[0], rear];
    expect(check('apartments', 'RGZ', box(5, 5, 16.5, 30), 4, {}, corner).byId.street.status).toBe('check');
    expect(check('apartments', 'RGZ', box(5, 5, 18, 30), 4, {}, corner).byId.street.status).toBe('over');
  });

  it('does not guess setbacks when the street is unknown or the outline is outside', () => {
    expect(check('house', 'GRZ', box(5, 6, 15, 30), 1, {}, []).byId.sides).toMatchObject({ label: 'Setbacks', status: 'check' });
    expect(check('house', 'GRZ', box(5, 6, 15, 30), 1, { within: false }).byId.sides).toMatchObject({ label: 'Setbacks', status: 'check' });
  });

  it('limits site coverage by zone', () => {
    const big = box(3, 6, 17, 40 - 3); // 434 m² of 800, 54%
    expect(check('house', 'NRZ', big, 1).byId.coverage.status).toBe('meets');
    expect(check('house', 'NRZ', big, 1, { footprintM2: 500 }).byId.coverage).toMatchObject({ status: 'over' });
    expect(check('house', 'GRZ', big, 1, { footprintM2: 500 }).byId.coverage.status).toBe('meets');
  });

  it('checks each block at its own height', () => {
    const low = { ring: ringAt(box(2, 6, 10, 30)), storeys: 1, heights: 3 };
    const tall = { ring: ringAt(box(10, 6, 15, 30)), storeys: 3, heights: 3 };
    const { byId } = check('townhouses', 'GRZ', box(2, 6, 15, 30), 3, { blocks: [low, tall] });
    expect(byId.sides.status).toBe('meets');
    expect(byId.height.detail).toContain('9.0 m, 3 storeys');
  });

  it('sets no setback figure under Clause 58, only room sizes', () => {
    const { result, byId } = check('apartments', 'C1Z', box(0.02, 0.02, 19, 39), 8);
    expect(result).toMatchObject({ state: 'checked', code: { clause: '58' } });
    expect(Object.keys(byId)).toEqual(['plate']);
  });

  it('checks only setbacks while the outline is still open', () => {
    const { byId } = check('house', 'GRZ', box(5, 6, 15, 30).slice(0, 2), 1, { footprintM2: null });
    expect(Object.keys(byId)).toEqual(['street', 'sides']);
  });

  it('gives no verdict without exactly one zone', () => {
    expect(check('house', 'GRZ', box(5, 6, 15, 30), 1, { zones: null }).result).toEqual({ state: 'no-zone' });
    expect(check('house', 'GRZ', box(5, 6, 15, 30), 1, { zones: ['GRZ', 'NRZ'] }).result.state).toBe('no-code');
    expect(check('house', 'GRZ', box(5, 6, 15, 30), 1, { zones: [] }).result.state).toBe('no-code');
  });
});

describe('floor plate', () => {
  it('measures the deepest part, not the overall size', () => {
    expect(plateDepthM(box(0, 0, 40, 12))).toBeCloseTo(12, 1);
    const l: Metres[] = [[0, 0], [30, 0], [30, 8], [8, 8], [8, 30], [0, 30]];
    expect(plateDepthM(l)).toBeGreaterThan(8);
    expect(plateDepthM(l)).toBeLessThan(9.5);
  });

  it('flags a plate too thin for a living room or too deep for daylight', () => {
    const wide = parcelRect(0, 0, 60, 60);
    const plate = (r: Metres[]) => check('apartments', 'RGZ', r, 4, { parcel: wide }).byId.plate.status;
    expect(plate(box(10, 10, 40, 13))).toBe('over');
    expect(plate(box(10, 10, 40, 13.5))).toBe('check');
    expect(plate(box(10, 10, 40, 28))).toBe('meets');
    expect(plate(box(10, 10, 40, 30))).toBe('check');
  });
});
