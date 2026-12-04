import type { EditHit } from './editHit';

export interface ScreenPx {
  x: number;
  y: number;
}

export type ResizeCursor = 'ew-resize' | 'ns-resize';

export function signedAreaPx(p: ScreenPx[]): number {
  let sum = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function screenOutwardNormal(ringScreen: ScreenPx[], edge: number): ScreenPx | null {
  const a = ringScreen[edge];
  const b = ringScreen[(edge + 1) % ringScreen.length];
  if (!a || !b) return null;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > 0)) return null;
  const sign = signedAreaPx(ringScreen) >= 0 ? 1 : -1;
  return { x: ((b.y - a.y) / len) * sign, y: (-(b.x - a.x) / len) * sign };
}

export const resizeCursorFor = (normal: ScreenPx): ResizeCursor => (Math.abs(normal.x) >= Math.abs(normal.y) ? 'ew-resize' : 'ns-resize');

export function edgeResizeCursor(ringScreen: ScreenPx[], edge: number): ResizeCursor | null {
  const n = screenOutwardNormal(ringScreen, edge);
  return n ? resizeCursorFor(n) : null;
}

export type EditCursor = ResizeCursor | 'move' | 'crosshair';

export function editCursor(ringScreen: ScreenPx[], hit: EditHit): EditCursor | null {
  if (hit.kind === 'vertex') return 'move';
  if (hit.kind === 'hinge') return 'crosshair';
  return edgeResizeCursor(ringScreen, hit.edge);
}
