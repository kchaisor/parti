// @vitest-environment jsdom
import { act, createElement, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { afterEach, describe, expect, it } from 'vitest';
import { BOX_MIN_PITCH_DEG } from './lib/sketch/tolerances';
import { useMapTilted } from './useMapTilted';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeMap(pitch: number) {
  const handlers = new Map<string, Set<() => void>>();
  return {
    pitch,
    getPitch() {
      return this.pitch;
    },
    on: (type: string, fn: () => void) => handlers.set(type, (handlers.get(type) ?? new Set()).add(fn)),
    off: (type: string, fn: () => void) => handlers.get(type)?.delete(fn),
    count: (type: string) => handlers.get(type)?.size ?? 0,
    fire(type: string) {
      handlers.get(type)?.forEach((fn) => fn());
    },
  };
}

const seen: boolean[] = [];
function Probe({ map, ready }: { map: ReturnType<typeof fakeMap>; ready: boolean }) {
  seen.push(useMapTilted({ current: map } as unknown as RefObject<MapLibreMap | null>, ready));
  return null;
}

const mount = (map: ReturnType<typeof fakeMap>, ready = true) => {
  const root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(Probe, { map, ready })));
  return root;
};

afterEach(() => {
  seen.length = 0;
});

describe('useMapTilted', () => {
  it('reports the pitch at mount and follows pitch events across the threshold', () => {
    const map = fakeMap(0);
    const root = mount(map);
    expect(seen[seen.length - 1]).toBe(false);
    map.pitch = BOX_MIN_PITCH_DEG;
    act(() => map.fire('pitch'));
    expect(seen[seen.length - 1]).toBe(true);
    map.pitch = 5;
    act(() => map.fire('pitch'));
    expect(seen[seen.length - 1]).toBe(false);
    act(() => root.unmount());
  });

  it('starts true when the map is already tilted, and stops listening on unmount', () => {
    const map = fakeMap(60);
    const root = mount(map);
    expect(seen[seen.length - 1]).toBe(true);
    expect(map.count('pitch')).toBe(1);
    act(() => root.unmount());
    expect(map.count('pitch')).toBe(0);
  });

  it('is false and silent until the map is ready', () => {
    const map = fakeMap(60);
    const root = mount(map, false);
    expect(seen[seen.length - 1]).toBe(false);
    expect(map.count('pitch')).toBe(0);
    act(() => root.unmount());
  });
});
