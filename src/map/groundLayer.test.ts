import { describe, expect, it, vi } from 'vitest';
import type { Ground } from '../lib/ground';
import { baseOf, groundOn, heightPixels, showGround } from './groundLayer';
import { SKETCH_SOURCE } from './sketch';

vi.mock('maplibre-gl', () => ({ addProtocol: vi.fn() }));

const flat = (m: number): Ground => ({ at: () => m, datumM: 40, intervalM: 1, contours: [] });

function fakeMap() {
  const sources = new Set<string>([SKETCH_SOURCE]);
  const calls: string[] = [];
  return {
    calls,
    addSource: (id: string) => void (sources.add(id), calls.push(`add ${id}`)),
    removeSource: (id: string) => void (sources.delete(id), calls.push(`remove ${id}`)),
    setTerrain: (t: { source: string } | null) => {
      if (t && !sources.has(t.source)) throw new Error('no such source');
      calls.push(t ? `terrain ${t.source}` : 'flat');
    },
    getLayer: () => undefined,
    on: vi.fn(),
    off: vi.fn(),
  };
}

describe('the ground on the map', () => {
  it('packs heights the way MapLibre reads Terrarium tiles, to 4 mm, below the lot as well as above', () => {
    for (const m of [40, 43.25, 31.9]) {
      const [r, g, b, a] = heightPixels(flat(m), 17, 118300, 80420);
      expect(r * 256 + g + b / 256 - 32768).toBeCloseTo(m - 40, 2);
      expect(a).toBe(255);
    }
  });

  it('swaps one ground for another, and flattens the map before its heights go', () => {
    const map = fakeMap();
    const ring: [number, number][] = [[145, -37.8], [145.0002, -37.8], [145.0002, -37.8002]];
    expect(baseOf(map, ring)).toBe(0);
    const [one, two] = [flat(42), flat(37)];
    showGround(map as never, one);
    expect([groundOn(map), baseOf(map, ring)]).toEqual([one, 2]);
    showGround(map as never, one);
    showGround(map as never, two);
    expect(baseOf(map, ring)).toBe(-3);
    showGround(map as never, null);
    expect(groundOn(map)).toBeNull();
    const names = [...new Set(map.calls.flatMap((c) => c.match(/ground-\d+/) ?? []))];
    expect(map.calls).toEqual([`add ${names[0]}`, `terrain ${names[0]}`, 'flat', `remove ${names[0]}`, `add ${names[1]}`, `terrain ${names[1]}`, 'flat', `remove ${names[1]}`]);
    expect(map.off).toHaveBeenCalledTimes(map.on.mock.calls.length);
  });
});
