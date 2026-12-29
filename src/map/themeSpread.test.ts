import { describe, expect, it } from 'vitest';
import { clipTo, radiusAt } from './themeSpread';

describe('the spread between dark and white', () => {
  it('grows from the lot to the furthest corner when it opens, and back when it closes', () => {
    const shares = [0, 0.25, 0.5, 0.75, 1];
    const out = shares.map((s) => radiusAt(s, 'out'));
    expect([out[0], out[4]]).toEqual([0, 1]);
    expect([...out].sort((a, b) => a - b)).toEqual(out);
    shares.forEach((s, i) => expect(radiusAt(s, 'in')).toBeCloseTo(out[4 - i], 9));
  });

  it('cuts each card where the circle is on the page, whatever corner the card starts from', () => {
    expect(clipTo({ x: 100, y: 80, r: 50 }, 'inside', 30, 20)).toBe('circle(50.0px at 70.0px 60.0px)');
    expect(clipTo({ x: 100, y: 80, r: 50 }, 'outside', 30, 20)).toContain('M70.0 60.0m-50.0 0a50.0 50.0 0 1 0 100.0 0');
  });
});
