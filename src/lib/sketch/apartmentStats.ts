import { HOME_SIZES, type HomeKind } from './apartmentRules';
import type { FloorPlan } from './apartments';

export interface MixRow {
  kind: HomeKind;
  label: string;
  count: number;
  smallestM2: number;
  largestM2: number;
}
export interface ApartmentStats {
  homes: number;
  /** Floor area inside apartments, on all floors. */
  netM2: number;
  /** Net over the whole floor area. */
  efficiency: number;
  mix: MixRow[];
}

export const floorsIn = (f: FloorPlan) => f.to - f.from + 1;

export function apartmentStats(floors: FloorPlan[]): ApartmentStats {
  const sum = (of: (f: FloorPlan) => number) => floors.reduce((total, f) => total + floorsIn(f) * of(f), 0);
  const netM2 = sum((f) => f.homes.reduce((n, h) => n + h.areaM2, 0));
  const mix = HOME_SIZES.flatMap(({ kind, label }): MixRow[] => {
    const areas = floors.flatMap((f) => f.homes.filter((h) => h.kind === kind).map((h) => h.areaM2));
    return areas.length ? [{ kind, label, count: sum((f) => f.homes.filter((h) => h.kind === kind).length), smallestM2: Math.min(...areas), largestM2: Math.max(...areas) }] : [];
  });
  return { homes: sum((f) => f.homes.length), netM2, efficiency: netM2 / sum((f) => f.areaM2), mix };
}

/** 'Floors 1–4', or 'Floor 5'. */
export const floorRange = (f: FloorPlan) => (f.from === f.to ? `Floor ${f.from}` : `Floors ${f.from}–${f.to}`);
