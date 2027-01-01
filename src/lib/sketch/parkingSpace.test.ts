import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ParkingSpaceView } from '../../ParkingSpaceView';
import { planApartments, type FloorPlan } from './apartments';
import { openEntrances } from './entrances';
import { openGroundM2 } from './openGround';
import { fitOnLot, hasParkingOverlay, parkingFor, sharedSpaceFor, usesOf, type LotBuilding } from './parkingSpace';
import { blocksOf } from './blocks';
import { parcelRect, ringAt } from './testGeo';

const ring = ringAt([[0, 0], [40, 0], [40, 18], [0, 18]]);
function floors(storeys: number, uses?: { floor: number; use: 'shops' | 'offices' | 'townhouses' }[]): FloorPlan[] {
  const plan = planApartments(ring, blocksOf(ring, { storeys }), 3);
  if (plan.kind !== 'ok') throw new Error(plan.reason);
  return openEntrances(plan, undefined, 180, uses).floors;
}
const block = (storeys: number, f: FloorPlan[] | null = floors(storeys)): LotBuilding => ({ kind: 'apartments', storeys, footprintM2: 720, floors: f });
const house: LotBuilding = { kind: 'house', storeys: 2, footprintM2: 150, floors: null };
const homes = (n: number) => ({ homes: n, shopM2: 0, officeM2: 0 });

describe('usesOf', () => {
  it('counts every apartment on every floor, and a house as one home', () => {
    const f = floors(5);
    const each = f[0].homes.length;
    expect(each).toBeGreaterThan(2);
    expect(usesOf([block(5, f), house])!.homes).toBe(each * 5 + 1);
  });

  it('counts a townhouse once and adds up shop floor', () => {
    const towns = floors(5, [{ floor: 1, use: 'townhouses' }]);
    const t = towns.flatMap((f) => f.premises).length;
    expect(t).toBeGreaterThan(0);
    const apartments = towns.reduce((n, f) => n + f.homes.length * (f.to - f.from + 1), 0);
    expect(usesOf([block(5, towns)])!.homes).toBe(apartments + t);
    const shops = floors(5, [{ floor: 1, use: 'shops' }]);
    expect(usesOf([block(5, shops)])!.shopM2).toBeCloseTo(shops.flatMap((f) => f.premises).reduce((n, p) => n + p.areaM2, 0), 3);
  });

  it('gives no total when the homes in one building are not known', () => {
    expect(usesOf([block(5), block(5, null)])).toBeNull();
    expect(usesOf([block(5), { ...house, kind: 'townhouses' }])).toBeNull();
  });
});

describe('parkingFor', () => {
  it('uses the rates for each category and rounds down', () => {
    expect(parkingFor(homes(24), 1)).toEqual({ min: 28, max: null });
    expect(parkingFor(homes(24), 2)).toEqual({ min: 24, max: null });
    expect(parkingFor(homes(24), 3)).toEqual({ min: 0, max: 48 });
    expect(parkingFor(homes(24), 4)).toEqual({ min: 0, max: 48 });
    for (const n of [5, 15, 35, 45]) expect(parkingFor(homes(n), 1).min).toBe((n * 6) / 5);
  });

  it('adds shops and offices', () => {
    expect(parkingFor({ homes: 10, shopM2: 200, officeM2: 100 }, 1).min).toBe(23);
    expect(parkingFor({ homes: 10, shopM2: 200, officeM2: 100 }, 4).max).toBe(22);
  });
});

describe('sharedSpaceFor', () => {
  const need = (n: number, storeys = 5, zones: string[] | null = ['RGZ1']) => sharedSpaceFor(n, [block(storeys, null)], zones, 2000);
  it.each([[9, 0, 0], [10, 30, 0], [12, 30, 0], [13, 30, 32.5], [88, 30, 220], [200, 30, 220]])('for %i homes asks for %i m² outdoors and %d m² more', (n, outdoorM2, extraM2) => {
    expect(need(n)).toEqual({ kind: 'needs', clause: '57.03', outdoorM2, extraM2 });
  });
  it('follows the code for the building, and says so where it has no figure', () => {
    expect(need(20, 8)).toMatchObject({ clause: '58.03' });
    expect(need(20, 3)).toMatchObject({ kind: 'unknown', reason: expect.stringContaining('Clause 55') });
    for (const zones of [null, [], ['GRZ1', 'C1Z'], ['IN1Z']]) expect(need(20, 5, zones).kind).toBe('unknown');
  });
});

describe('fit on the lot', () => {
  const parcel = parcelRect(-10, -10, 50, 30);
  it('takes the buildings off the lot', () => {
    expect(openGroundM2(parcel, [720, 150])).toBeCloseTo(60 * 40 - 870, -1);
    expect(openGroundM2(parcel, [5000])).toBe(0);
  });
  it('weighs the cars and outdoor shared space against the open ground', () => {
    const shared = { kind: 'needs', clause: '58.03', outdoorM2: 30, extraM2: 60 } as const;
    const fit = fitOnLot({ min: 40, max: null }, shared, 800, 500);
    expect(fit.parkingM2).toBeCloseTo(842.4, 5);
    expect(fit.leftM2).toBeCloseTo(-72.4, 5);
    expect(fit.levelsUnder).toBe(2);
  });
});

it('spots a Parking Overlay by its code', () => {
  expect(hasParkingOverlay(['DDO2', 'PO1'])).toBe(true);
  expect(hasParkingOverlay(['PAO', 'PO'])).toBe(true);
  expect(hasParkingOverlay(['PAO', 'HO12'])).toBe(false);
});

describe('ParkingSpaceView', () => {
  const view = (props: Partial<Parameters<typeof ParkingSpaceView>[0]> = {}) =>
    renderToString(createElement(ParkingSpaceView, { buildings: [block(5)], parcel: parcelRect(-10, -10, 50, 30), zones: ['RGZ1'], overlays: [], category: null, onCategory: () => {}, ...props })).replace(/<!-- -->/g, '');

  it('never guesses the category: it shows all four and no verdict until one is picked', () => {
    const html = view();
    expect(html).toContain('data-testid="category-unknown"');
    expect(html).not.toContain('data-testid="lot-fit"');
    expect(html).not.toContain('aria-pressed="true"');
    for (const c of [1, 2, 3, 4]) expect(html).toContain(`Category ${c}`);
    expect(view({ category: 1 })).toContain('data-testid="lot-fit"');
    expect(view({ category: 1 })).not.toContain('counted in that');
    expect(view({ category: 1, zones: null })).toContain('Shared space isn’t counted in that');
  });
  it('warns about a Parking Overlay, and about overlays it could not read', () => {
    expect(view({ overlays: ['PO1'] })).toContain('data-testid="parking-overlay"');
    expect(view({ overlays: null })).toContain('data-testid="overlay-unknown"');
    expect(view()).not.toMatch(/parking-overlay|overlay-unknown/);
  });
  it('says so when homes are not known, and stays away without apartments', () => {
    expect(view({ buildings: [block(5, null)] })).toContain('data-testid="parking-unknown"');
    expect(view({ buildings: [house] })).toBe('');
  });
});
