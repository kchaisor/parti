import { describe, expect, it } from 'vitest';
import { edgeResizeCursor, resizeCursorFor, screenOutwardNormal, type ScreenPx } from './edgeScreen';

const rect: ScreenPx[] = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }];
const both = (ring: ScreenPx[]) => [ring, [...ring].reverse()];

describe('edge resize cursor', () => {
  it('is ns-resize on horizontal edges and ew-resize on vertical ones, either winding', () => {
    for (const ring of both(rect)) {
      const n = ring.length;
      const find = (a: ScreenPx, b: ScreenPx) => ring.findIndex((p, i) => (p === a && ring[(i + 1) % n] === b) || (p === b && ring[(i + 1) % n] === a));
      expect(edgeResizeCursor(ring, find(rect[0], rect[1]))).toBe('ns-resize');
      expect(edgeResizeCursor(ring, find(rect[2], rect[3]))).toBe('ns-resize');
      expect(edgeResizeCursor(ring, find(rect[1], rect[2]))).toBe('ew-resize');
      expect(edgeResizeCursor(ring, find(rect[3], rect[0]))).toBe('ew-resize');
    }
  });

  it('the normal points away from the interior either winding, so the cursor follows the normal, not the edge', () => {
    for (const ring of both(rect)) {
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        const n = screenOutwardNormal(ring, i)!;
        expect(n.x * ((a.x + b.x) / 2 - 100) + n.y * ((a.y + b.y) / 2 - 50)).toBeGreaterThan(0);
        expect(n.x * (b.x - a.x) + n.y * (b.y - a.y)).toBeCloseTo(0, 9);
      });
    }
  });

  it('diagonal edges pick the dominant normal axis, with ties going to ew-resize', () => {
    const diamond: ScreenPx[] = [{ x: 100, y: 0 }, { x: 200, y: 100 }, { x: 100, y: 200 }, { x: 0, y: 100 }];
    for (const ring of both(diamond)) for (let i = 0; i < 4; i++) expect(edgeResizeCursor(ring, i)).toBe('ew-resize');
    const flat: ScreenPx[] = [{ x: 0, y: 0 }, { x: 300, y: 60 }, { x: 300, y: 160 }, { x: 0, y: 100 }];
    for (const ring of both(flat)) {
      const cursors = ring.map((_, i) => edgeResizeCursor(ring, i));
      expect(cursors.filter((c) => c === 'ns-resize')).toHaveLength(2);
    }
    expect(resizeCursorFor({ x: 0.6, y: -0.8 })).toBe('ns-resize');
    expect(resizeCursorFor({ x: -0.8, y: 0.6 })).toBe('ew-resize');
    expect(resizeCursorFor({ x: 0.7071, y: 0.7071 })).toBe('ew-resize');
  });

  it('returns null for a missing or zero-length edge', () => {
    expect(edgeResizeCursor(rect, 9)).toBeNull();
    expect(edgeResizeCursor([{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 5, y: 5 }], 0)).toBeNull();
  });
});
