import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachParcelHover, setParcelHoverLocked, type HoverEvent, type HoverMap } from './hover';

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

describe('parcel hover lock', () => {
  const move = (l: Map<string, (e: HoverEvent) => void>, id: string) => l.get('mousemove')!({ features: [{ id }] });

  it('while locked a mousemove over another parcel sets nothing and the cursor is not pointer', () => {
    const { map, listeners, states, canvas } = fakeMap();
    attachParcelHover(map, 'parcels', 'parcels-fill');
    setParcelHoverLocked(map, true);
    move(listeners, 'b');
    expect(states).toEqual([]);
    expect(canvas.style.cursor).toBe('');
  });

  it('locking clears a current hover at once, without touching the cursor', () => {
    const { map, listeners, states, canvas } = fakeMap();
    attachParcelHover(map, 'parcels', 'parcels-fill');
    move(listeners, 'a');
    expect(states).toEqual([{ hover: true }]);
    canvas.style.cursor = 'grabbing';
    setParcelHoverLocked(map, true);
    expect(states).toEqual([{ hover: true }, { hover: false }]);
    listeners.get('mouseleave')!({});
    expect(canvas.style.cursor).toBe('grabbing');
    expect(states).toHaveLength(2);
  });

  it('after unlock hover works again, including on the parcel it was cleared from', () => {
    const { map, listeners, states, canvas } = fakeMap();
    attachParcelHover(map, 'parcels', 'parcels-fill');
    move(listeners, 'a');
    setParcelHoverLocked(map, true);
    setParcelHoverLocked(map, false);
    move(listeners, 'a');
    expect(states).toEqual([{ hover: true }, { hover: false }, { hover: true }]);
    expect(canvas.style.cursor).toBe('pointer');
  });

  it('the detach function unlocks and stops the hover', () => {
    const { map, listeners, states } = fakeMap();
    const detach = attachParcelHover(map, 'parcels', 'parcels-fill');
    setParcelHoverLocked(map, true);
    detach();
    setParcelHoverLocked(map, true);
    move(listeners, 'a');
    expect(states).toEqual([]);
  });

  it('locking a map with no hover attached is a no-op', () => {
    expect(() => setParcelHoverLocked({}, true)).not.toThrow();
  });
});
