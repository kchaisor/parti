import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachParcelHover, type HoverEvent, type HoverMap } from './hover';

function fakeMap() {
  const listeners = new Map<string, (e: HoverEvent) => void>();
  const states: Record<string, boolean>[] = [];
  const canvas = { style: { cursor: '' } };
  const map: HoverMap = {
    on: (type, _layer, listener) => void listeners.set(type, listener),
    setFeatureState: (_target, state) => void states.push(state),
    getCanvas: () => canvas,
  };
  return { map, listeners, states, canvas };
}

afterEach(() => vi.unstubAllGlobals());

describe('parcel hover', () => {
  it('highlights from already-loaded features without touching the network', () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('network on hover');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { map, listeners, states, canvas } = fakeMap();
    attachParcelHover(map, 'parcels', 'parcels-fill');

    for (let i = 0; i < 200; i++) listeners.get('mousemove')!({ features: [{ id: i % 2 ? 'a' : 'b' }] });
    listeners.get('mouseleave')!({});

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(states.at(-1)).toEqual({ hover: false });
    expect(canvas.style.cursor).toBe('');
  });

  it('does not repeat feature-state writes while the pointer stays on one parcel', () => {
    const { map, listeners, states } = fakeMap();
    attachParcelHover(map, 'parcels', 'parcels-fill');
    for (let i = 0; i < 50; i++) listeners.get('mousemove')!({ features: [{ id: 'a' }] });
    expect(states).toEqual([{ hover: true }]);
  });
});
