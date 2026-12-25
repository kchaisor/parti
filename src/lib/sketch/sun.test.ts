import { describe, expect, it } from 'vitest';
import { clock, sunDate, sunPosition } from './sun';

const MELBOURNE: [number, number] = [144.96, -37.81];

describe('sun position over Melbourne', () => {
  it('stands at latitude minus tilt when it crosses due north, on both days', () => {
    for (const [day, noon] of [['september', 52], ['june', 28.75]] as const) {
      const highest = Array.from({ length: 121 }, (_, i) => sunPosition(sunDate(day, 11 * 60 + 15 + i, 2026), MELBOURNE)).sort((a, b) => b.altitudeDeg - a.altitudeDeg)[0];
      expect(highest.altitudeDeg).toBeCloseTo(noon, 0);
      expect(Math.min(highest.azimuthDeg, 360 - highest.azimuthDeg)).toBeLessThan(1);
    }
  });

  it('rises due east and sets due west at the equinox, twelve hours apart', () => {
    const up = Array.from({ length: 1440 }, (_, m) => m).filter((m) => sunPosition(sunDate('september', m, 2026), MELBOURNE).altitudeDeg > 0);
    expect(up.length).toBeGreaterThan(710);
    expect(up.length).toBeLessThan(730);
    expect(sunPosition(sunDate('september', up[0], 2026), MELBOURNE).azimuthDeg).toBeCloseTo(90, -0.5);
    expect(sunPosition(sunDate('september', up[up.length - 1], 2026), MELBOURNE).azimuthDeg).toBeCloseTo(270, -0.5);
  });

  it('is in the north-east in the morning and the north-west in the afternoon', () => {
    expect(sunPosition(sunDate('june', 9 * 60), MELBOURNE).azimuthDeg).toBeLessThan(90);
    expect(sunPosition(sunDate('june', 15 * 60), MELBOURNE).azimuthDeg).toBeGreaterThan(270);
  });

  it('reads the clock in Victorian standard time', () => {
    const local = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', dateStyle: 'short', timeStyle: 'short' });
    expect(local.format(sunDate('september', 9 * 60, 2026)).replace(/\s/g, ' ')).toBe('22/9/26, 9:00 am');
    expect(local.format(sunDate('june', 15 * 60, 2026)).replace(/\s/g, ' ')).toBe('21/6/26, 3:00 pm');
    expect([clock(0), clock(585), clock(720), clock(915)]).toEqual(['12:00 am', '9:45 am', '12:00 pm', '3:15 pm']);
  });
});
