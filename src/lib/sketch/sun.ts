import type { Position } from '../geo';

export interface SunPosition {
  /** Degrees clockwise from true north. */
  azimuthDeg: number;
  altitudeDeg: number;
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const wrap = (d: number) => ((d % 360) + 360) % 360;

/** Where the sun is, to about a hundredth of a degree (NOAA's low-precision solar equations, no refraction). */
export function sunPosition(at: Date, [lng, lat]: Position): SunPosition {
  const days = at.getTime() / 86_400_000 - 10_957.5; // since noon UTC, 1 January 2000
  const anomaly = rad(357.529 + 0.98560028 * days);
  const longitude = rad(280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly));
  const tilt = rad(23.439 - 0.00000036 * days);
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const sidereal = 280.46061837 + 360.98564736629 * days + lng;
  const hour = rad(sidereal) - ascension;
  const phi = rad(lat);
  const altitude = Math.asin(Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hour));
  const azimuth = Math.atan2(-Math.sin(hour), Math.tan(declination) * Math.cos(phi) - Math.sin(phi) * Math.cos(hour));
  return { azimuthDeg: wrap(deg(azimuth)), altitudeDeg: deg(altitude) };
}

export type SunDay = 'september' | 'june';

/** Both days fall outside daylight saving, so Victorian clocks read UTC+10. */
export const SUN_DAYS: Record<SunDay, { label: string; month: number; date: number }> = {
  september: { label: '22 September', month: 8, date: 22 },
  june: { label: '21 June', month: 5, date: 21 },
};
const AEST_OFFSET_MIN = 600;

/** `minutes` is Victorian clock time, counted from midnight. */
export function sunDate(day: SunDay, minutes: number, year = new Date().getFullYear()): Date {
  const { month, date } = SUN_DAYS[day];
  return new Date(Date.UTC(year, month, date) + (minutes - AEST_OFFSET_MIN) * 60_000);
}

export function clock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
