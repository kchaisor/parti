import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { geometryBounds } from './geo';
import { heightTileAt, heightTileOf, heightTilesAround, unpackBuildings, type HeightIndex, type PackedPiece } from './heightTiles';
import { parcelRect } from './sketch/testGeo';
import { aroundLot, countHeights, type NearBuilding } from './surroundings';

const FITZROY: [number, number] = [144.97818, -37.7979];

describe('height tiles', () => {
  it('numbers tiles as web maps do', () => {
    expect(heightTileAt([0.0001, -0.0001])).toBe('65536/65536');
    expect(heightTileAt(FITZROY)).toBe('118320/80420');
  });

  it('asks for the tiles within reach of a lot and one more all round', () => {
    const lot = parcelRect(0, 0, 20, 40);
    const near = heightTilesAround(lot, 500);
    expect(near).toContain(heightTileOf(lot));
    expect(near).toContain(heightTileOf(parcelRect(510, 0, 530, 20)));
    expect(new Set(near).size).toBe(near.length);
    expect(near.length).toBeLessThanOrEqual(64);
  });

  it('unpacks outlines, heights and who measured them', () => {
    const tile = heightTileAt(FITZROY);
    const ring = [1000, 1000, 400, 0, 0, 200, -400, 0];
    const packed: PackedPiece[] = [[0, 96, 0, 0, ring], [0, 420, 96, 0, ring], [1, 70, 0, -1, ring], [2, 0, 0, -1, ring]];
    const out = unpackBuildings(tile, packed, [{ name: 'City of Melbourne' }]);
    expect(out.map((b) => b.properties)).toEqual([
      { building: `${tile}/0`, render_height: 9.6, render_min_height: 0, known: true, survey: 'City of Melbourne' },
      { building: `${tile}/0`, render_height: 42, render_min_height: 9.6, known: true, survey: 'City of Melbourne' },
      { building: `${tile}/1`, render_height: 7, render_min_height: 0, known: true },
      { building: `${tile}/2`, render_min_height: 0, known: false },
    ]);
    const [w, s, e, n] = geometryBounds(out[0].geometry);
    expect((e - w) * 111_195 * Math.cos((37.8 * Math.PI) / 180)).toBeCloseTo(23.6, 0);
    expect((n - s) * 111_195).toBeCloseTo(11.8, 0);
    expect(heightTileOf(out[0].geometry)).toBe(tile);
  });
});

describe('the height files', () => {
  const folder = join(__dirname, '../../public/heights');
  const read = (name: string) => JSON.parse(readFileSync(join(folder, name), 'utf8'));
  const index = read('index.json') as HeightIndex;

  it('has a file for each tile listed, and no others', () => {
    expect(readdirSync(folder).sort()).toEqual(['index.json', ...index.tiles.map((t) => `${t.replace('/', '_')}.json`)].sort());
  });

  it('knows the Rialto towers, near 250 m', () => {
    const tile = heightTileAt([144.95785, -37.81895]);
    const near = [tile, ...heightTilesAround({ type: 'Polygon', coordinates: [[[144.95785, -37.81895]]] }, 10)].filter((t) => index.tiles.includes(t));
    const tops = [...new Set(near)].flatMap((t) => unpackBuildings(t, read(`${t.replace('/', '_')}.json`), index.surveys)).filter(({ geometry }) => {
      const [w, s, e, n] = geometryBounds(geometry);
      return w < 144.9584 && e > 144.9573 && s < -37.8186 && n > -37.8193;
    }).map((b) => (b.properties.render_height as number) ?? 0);
    expect(Math.max(...tops)).toBeGreaterThan(235);
    expect(Math.max(...tops)).toBeLessThan(275);
  });
});

describe('countHeights', () => {
  it('counts the pieces of one building once', () => {
    const piece = (properties: Partial<NearBuilding['properties']>): NearBuilding => ({ type: 'Feature', geometry: parcelRect(0, 0, 5, 5), properties: { base: 0, height: 5, known: true, away: 9, ...properties } });
    const melbourne = 'City of Melbourne';
    expect(countHeights([piece({ building: 'a', survey: melbourne }), piece({ building: 'a', survey: melbourne }), piece({ building: 'b', survey: melbourne }), piece({ building: 'c', known: false }), piece({}), piece({ known: false })])).toEqual({
      shown: 5,
      unknown: 2,
      surveys: [{ name: melbourne, count: 2 }],
    });
  });
});

describe('aroundLot with surveyed buildings', () => {
  it('trusts a surveyed 5 m, and still stands in where there is no height', () => {
    const place = aroundLot(parcelRect(0, 0, 20, 40));
    const at = (properties: Record<string, unknown>) => place({ geometry: parcelRect(50, 0, 60, 10), properties })?.properties;
    expect(at({ render_height: 5, known: true, survey: 'City of Melbourne' })).toMatchObject({ height: 5, known: true, survey: 'City of Melbourne' });
    expect(at({ known: false })).toMatchObject({ height: 5, known: false });
    expect(at({ known: false })).not.toHaveProperty('survey');
  });
});
