// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { attachTouchInput, type DirectKind } from './touchInput';

function setup(claims: (kind: DirectKind) => boolean = () => true) {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  document.body.appendChild(container);
  const gesture = { move: vi.fn(), end: vi.fn(), cancel: vi.fn() };
  const calls = { stopMap: vi.fn(), onNavigate: vi.fn(), onMouse: vi.fn(), onPen: vi.fn() };
  const mapTouch = vi.fn();
  container.addEventListener('touchstart', mapTouch);
  container.addEventListener('touchmove', mapTouch);
  const begin = vi.fn((_: unknown, kind: DirectKind) => (claims(kind) ? gesture : null));
  const handle = attachTouchInput({ container, begin, ...calls });
  const pointer = (type: string, id: number, pointerType: string, x = 0, y = 0) =>
    canvas.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }), { pointerId: id, pointerType }));
  const touch = (type: string, count: number) => {
    const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: { length: count } });
    canvas.dispatchEvent(e);
    return e;
  };
  return { gesture, begin, handle, pointer, touch, mapTouch, ...calls };
}

describe('Pencil and finger routing', () => {
  it('keeps a claimed gesture from the map until every touch has lifted', () => {
    const h = setup();
    h.pointer('pointerdown', 1, 'pen', 5, 6);
    expect(h.begin).toHaveBeenCalledWith({ x: 5, y: 6 }, 'pen');
    expect(h.touch('touchstart', 1).defaultPrevented).toBe(true);
    h.pointer('pointermove', 1, 'pen', 9, 9);
    expect(h.gesture.move).toHaveBeenCalledWith([{ x: 9, y: 9 }]);
    h.pointer('pointerup', 1, 'pen', 10, 10);
    expect(h.gesture.end).toHaveBeenCalledWith({ x: 10, y: 10 });
    h.touch('touchend', 0);
    expect(h.mapTouch).not.toHaveBeenCalled();
    expect(h.touch('touchstart', 1).defaultPrevented).toBe(false);
    expect(h.mapTouch).toHaveBeenCalledTimes(1);
  });

  it('leaves the mouse and unclaimed touches to the map', () => {
    const h = setup(() => false);
    h.pointer('pointerdown', 1, 'mouse');
    expect(h.begin).not.toHaveBeenCalled();
    expect(h.onMouse).toHaveBeenCalled();
    h.pointer('pointerup', 1, 'mouse');
    h.pointer('pointerdown', 2, 'touch');
    h.touch('touchstart', 1);
    expect(h.onNavigate).toHaveBeenCalled();
    expect(h.handle.navigating()).toBe(true);
    expect(h.mapTouch).toHaveBeenCalledTimes(1);
  });

  it('a second finger cancels the drawing and hands both fingers to the map', () => {
    const h = setup();
    h.gesture.cancel.mockImplementation(() => expect(h.handle.navigating()).toBe(true));
    h.pointer('pointerdown', 1, 'touch');
    h.touch('touchstart', 1);
    h.pointer('pointerdown', 2, 'touch');
    h.touch('touchstart', 2);
    expect(h.gesture.cancel).toHaveBeenCalledTimes(1);
    expect(h.mapTouch).toHaveBeenCalledTimes(1);
    h.pointer('pointerup', 1, 'touch');
    expect(h.gesture.end).not.toHaveBeenCalled();
  });

  it('ignores a palm that lands during a Pencil stroke, and while it stays down afterwards', () => {
    const h = setup();
    h.pointer('pointerdown', 1, 'pen');
    h.pointer('pointerdown', 2, 'touch');
    h.touch('touchstart', 2);
    h.pointer('pointerup', 1, 'pen');
    h.touch('touchend', 1);
    h.touch('touchmove', 1);
    expect(h.gesture.cancel).not.toHaveBeenCalled();
    expect(h.gesture.end).toHaveBeenCalledTimes(1);
    expect(h.mapTouch).not.toHaveBeenCalled();
  });

  it('a Pencil takes over from a palm that landed first', () => {
    const h = setup((kind) => kind === 'pen');
    h.pointer('pointerdown', 1, 'touch');
    h.touch('touchstart', 1);
    h.pointer('pointerdown', 2, 'pen');
    h.touch('touchstart', 2);
    expect(h.stopMap).toHaveBeenCalledTimes(1);
    expect(h.mapTouch).toHaveBeenCalledTimes(1);
  });

  it('cancels when the browser takes the pointer, and on detach', () => {
    const h = setup();
    h.pointer('pointerdown', 1, 'pen');
    h.pointer('pointercancel', 1, 'pen');
    expect(h.gesture.cancel).toHaveBeenCalledTimes(1);
    h.handle.detach();
    h.pointer('pointerdown', 2, 'pen');
    expect(h.begin).toHaveBeenCalledTimes(1);
  });
});
