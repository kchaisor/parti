import { describe, expect, it } from 'vitest';
import type { PolygonGeometry, Position } from '../geo';
import { insideRing, signedAreaM } from './clip';
import { localProjector, type Metres } from './projection';
import { duration, reachOf, separateLots, shadedLots, sideOf, windowShadows } from './shadedLots';
import { castShadow, lotAreaM2, sharedM2, type ShadowPart } from './shadow';
import { ORIGIN, parcelRect, ringAt } from './testGeo';
import { rng, rotate } from './testShapes';

const { project } = localProjector(ORIGIN);
const HALF: { altitudeDeg: number } = { altitudeDeg: 45 };
const L: Metres[] = [[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]];
const rect = (x0: number, y0: number, x1: number, y1: number): Metres[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const part = (ring: Metres[], heightM: number): ShadowPart => ({ rings: [ringAt(ring)], heightM });
const areaOf = (pieces: Position[][]) => pieces.reduce((n, p) => n + Math.abs(signedAreaM(p.map(project))), 0);
const feature = (prop_pfi: string, geometry: PolygonGeometry) => ({ type: 'Feature' as const, geometry, properties: { prop_pfi } });

describe('castShadow', () => {
  it('falls away from the sun, as long as the building is tall at 45 degrees', () => {
    const shadow = castShadow([part(rect(0, 0, 10, 10), 12)], { ...HALF, azimuthDeg: 0 })!;
    expect(areaOf(shadow.pieces)).toBeCloseTo(220, 3);
    expect(shadow.onLotM2(parcelRect(0, -30, 10, 0))).toBeCloseTo(120, 3);
    expect(shadow.onLotM2(parcelRect(0, 10, 10, 30))).toBeCloseTo(0, 3);
    expect(shadow.onLotM2(parcelRect(5, -6, 40, -2))).toBeCloseTo(20, 3);
  });

  it('gives each block its own length and counts overlaps once', () => {
    const shadow = castShadow([part(rect(0, 0, 10, 10), 6), part(rect(10, 0, 20, 10), 15), part(rect(0, 10, 20, 20), 30)], { ...HALF, azimuthDeg: 0 })!;
    expect(shadow.onLotM2(parcelRect(0, -50, 20, 0))).toBeCloseTo(10 * 20 + 10 * 20, 3);
  });

  it('matches a brute-force check, point by point, for rotated L shapes with mixed heights', () => {
    const rand = rng(7);
    for (let k = 0; k < 12; k++) {
      const turn = rand() * 360;
      const parts = [part(rotate(L, turn), 5 + rand() * 20), part(rotate(rect(8, 8, 20, 20), turn), 5 + rand() * 20)];
      const sun = { azimuthDeg: rand() * 360, altitudeDeg: 15 + rand() * 50 };
      const shadow = castShadow(parts, sun)!;
      const pieces = shadow.pieces.map((p) => p.map(project));
      const toSun: Metres = [Math.sin((sun.azimuthDeg * Math.PI) / 180), Math.cos((sun.azimuthDeg * Math.PI) / 180)];
      const perM = 1 / Math.tan((sun.altitudeDeg * Math.PI) / 180);
      const solid = parts.map((p) => ({ ring: p.rings[0].map(project), reach: p.heightM * perM }));
      let wrong = 0;
      for (let i = 0; i < 400; i++) {
        const p: Metres = [(rand() - 0.5) * 160, (rand() - 0.5) * 160];
        const expected = solid.some(({ ring, reach }) => Array.from({ length: 401 }, (_, s) => (s / 400) * reach).some((d) => insideRing([p[0] + toSun[0] * d, p[1] + toSun[1] * d], ring)));
        const hits = pieces.filter((ring) => insideRing(p, ring)).length;
        if (hits !== (expected ? 1 : 0)) wrong++;
      }
      // The brute-force march can step over a corner, so allow the odd miss.
      expect(wrong).toBeLessThanOrEqual(2);
    }
  });

  it('runs further downhill and stops sooner uphill', () => {
    const block = (sun: number, groundAt?: (p: Position) => number) => {
      const shadow = castShadow([part(rect(0, 0, 10, 10), 12)], { ...HALF, azimuthDeg: sun }, groundAt)!;
      return areaOf(shadow.pieces) / 10 - 10;
    };
    /** Ground at 0 along the building's south wall, rising to the north. */
    const hill = (p: Position) => project(p)[1] * 0.2;
    // From the south wall: 12 m of height over a fall of 1 in 5 with the sun at 45 degrees.
    expect(block(0, hill)).toBeCloseTo(12 / 0.8, 2);
    // From the north wall, where the ground is already 2 m up.
    expect(block(180, hill)).toBeCloseTo(10 / 1.2, 2);
    expect(block(0, () => 0)).toBeCloseTo(12, 6);
  });

  it('lands where a block stands, not where the lot is level', () => {
    // The same block set 3 m lower, on ground 3 m lower, throws the same shadow.
    const at = (levelM: number) => areaOf(castShadow([part(L, 9 + levelM)], { altitudeDeg: 30, azimuthDeg: 20 }, () => levelM)!.pieces);
    expect(at(-3)).toBeCloseTo(at(0), 6);
    expect(at(70)).toBeCloseTo(at(0), 6);
  });

  it('matches a brute-force check on uneven ground, for blocks at their own levels', () => {
    const rand = rng(23);
    for (let k = 0; k < 10; k++) {
      const [east, north, turn] = [(rand() - 0.5) * 0.3, (rand() - 0.5) * 0.3, rand() * 360];
      const z = ([x, y]: Metres) => 50 + x * east + y * north + 0.8 * Math.sin(x / 9) * Math.cos(y / 11);
      const parts = [part(rotate(L, turn), 60 + rand() * 8), part(rotate(rect(8, 8, 20, 20), turn), 58 + rand() * 12)];
      const sun = { azimuthDeg: rand() * 360, altitudeDeg: 25 + rand() * 40 };
      const pieces = castShadow(parts, sun, (p) => z(project(p)))!.pieces.map((p) => p.map(project));
      const toSun: Metres = [Math.sin((sun.azimuthDeg * Math.PI) / 180), Math.cos((sun.azimuthDeg * Math.PI) / 180)];
      const climb = Math.tan((sun.altitudeDeg * Math.PI) / 180);
      const solid = parts.map((p) => ({ ring: p.rings[0].map(project), topM: p.heightM }));
      let wrong = 0;
      let shaded = 0;
      for (let i = 0; i < 400; i++) {
        const p: Metres = [(rand() - 0.5) * 70, (rand() - 0.5) * 70];
        const expected = solid.some(({ ring, topM }) => insideRing(p, ring) || Array.from({ length: 400 }, (_, s) => s * 0.2).some((d) => z(p) + d * climb <= topM && insideRing([p[0] + toSun[0] * d, p[1] + toSun[1] * d], ring)));
        if (expected) shaded++;
        const hits = pieces.filter((ring) => insideRing(p, ring)).length;
        if (hits !== (expected ? 1 : 0)) wrong++;
      }
      expect(shaded).toBeGreaterThan(20);
      // The edge is followed to a quarter of a metre, so a point right beside it may fall on the other side.
      expect(wrong).toBeLessThanOrEqual(4);
    }
  });

  it('shows nothing when the sun is down or nearly so', () => {
    expect(castShadow([part(L, 9)], { azimuthDeg: 90, altitudeDeg: 2 })).toBeNull();
    expect(castShadow([], { azimuthDeg: 0, altitudeDeg: 40 })).toBeNull();
  });
});

describe('lots in shadow', () => {
  const site = parcelRect(0, 0, 15, 40);
  const building = [part(rect(2, 2, 13, 30), 12)];
  const south = feature('south', parcelRect(0, -40, 15, 0));
  const north = feature('north', parcelRect(0, 40, 15, 80));
  const west = feature('west', parcelRect(-15, 0, 0, 40));

  it('shades the south lot all day, the west lot in the morning and the north lot never', () => {
    const lots = shadedLots(site, [north, west, south], windowShadows(building, 'june'));
    expect(lots.map((l) => [l.pfi, l.side])).toEqual([['south', 'South'], ['west', 'West']]);
    expect(lots[0].minutes).toBe(360);
    expect(lots[1].minutes).toBeGreaterThan(60);
    expect(lots[1].minutes).toBeLessThan(240);
    expect(lots[0].peakShare).toBeGreaterThan(0);
    expect(lots[0].peakShare).toBeLessThanOrEqual(1);
  });

  it('shades less in September than in June', () => {
    const peak = (day: 'june' | 'september') => shadedLots(site, [south], windowShadows(building, day))[0].peakShare;
    expect(peak('september')).toBeLessThan(peak('june'));
  });

  it('counts stacked titles once and leaves out the ones on the site itself', () => {
    const lots = separateLots(site, [feature('own', site), feature('unit', parcelRect(0, -20, 15, 0)), south, feature('copy', south.geometry), west]);
    expect(lots.map((l) => l.properties.prop_pfi).sort()).toEqual(['south', 'west']);
  });

  it('keeps a lot that wraps around the site', () => {
    const wrap: PolygonGeometry = { type: 'Polygon', coordinates: [ringAt([[-20, -20], [40, -20], [40, 60], [-20, 60], [-20, -20]]), ringAt([[0, 0], [0, 40], [15, 40], [15, 0], [0, 0]])] };
    expect(lotAreaM2(wrap)).toBeCloseTo(60 * 80 - 600, 1);
    expect(sharedM2(site, wrap)).toBeCloseTo(0, 3);
    expect(separateLots(site, [feature('wrap', wrap)])).toHaveLength(1);
  });

  it('names directions, durations and the ground the shadow covers', () => {
    expect(sideOf(site, parcelRect(20, -40, 35, -5))).toBe('South-east');
    expect([duration(45), duration(360), duration(195)]).toEqual(['45 min', '6 h', '3 h 15 min']);
    expect(reachOf([])).toBeNull();
    expect(reachOf(windowShadows(building, 'june'))![1]).toBeLessThan(ORIGIN[1]);
  });
});
