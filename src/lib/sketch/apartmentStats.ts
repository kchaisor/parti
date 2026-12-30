import { HOME_SIZES, premisesSize, type HomeKind, type PremisesKind } from './apartmentRules';
import type { FloorPlan } from './apartments';

export interface MixRow {
  kind: HomeKind | PremisesKind;
  label: string;
  count: number;
  smallestM2: number;
  largestM2: number;
}
export interface ApartmentStats {
  homes: number;
  townhouses: number;
  shops: number;
  offices: number;
  /** Floor area inside apartments, townhouses and shops, on all floors. */
  netM2: number;
  /** Net over the whole floor area. */
  efficiency: number;
  /** Share of the apartments with air from two sides. */
  crossVentilated: number;
  mix: MixRow[];
}

export const floorsIn = (f: FloorPlan) => f.to - f.from + 1;

export function apartmentStats(floors: FloorPlan[]): ApartmentStats {
  const sum = (of: (f: FloorPlan) => number) => floors.reduce((total, f) => total + floorsIn(f) * of(f), 0);
  /** Every shop, office and townhouse, once for each time it is built. */
  const premises = floors.flatMap((f) => f.premises.flatMap((p) => Array.from({ length: floorsIn(f) / p.floors }, () => p)));
  const netM2 = sum((f) => f.homes.reduce((n, h) => n + h.areaM2, 0)) + premises.reduce((n, p) => n + p.areaM2, 0);
  const row = (kind: MixRow['kind'], label: string, count: number, areas: number[]): MixRow[] =>
    areas.length ? [{ kind, label, count, smallestM2: Math.min(...areas), largestM2: Math.max(...areas) }] : [];
  const mix = [
    ...HOME_SIZES.flatMap(({ kind, label }) => {
      const of = (f: FloorPlan) => f.homes.filter((h) => h.kind === kind);
      return row(kind, label, sum((f) => of(f).length), floors.flatMap((f) => of(f).map((h) => h.areaM2)));
    }),
    ...(['town2', 'town3', 'shop', 'office'] as const).flatMap((kind) => {
      const areas = premises.filter((p) => p.kind === kind).map((p) => p.areaM2);
      return row(kind, premisesSize(kind).label, areas.length, areas);
    }),
  ];
  const count = (kind: PremisesKind) => premises.filter((p) => p.kind === kind).length;
  const homes = sum((f) => f.homes.length);
  return { homes, crossVentilated: homes ? sum((f) => f.homes.filter((h) => h.crossVentilated).length) / homes : 0, townhouses: count('town2') + count('town3'), shops: count('shop'), offices: count('office'), netM2, efficiency: netM2 / sum((f) => f.areaM2), mix };
}

/** 'Floors 1–4', 'Floor 5' or 'Ground floor'. */
export const floorRange = (f: FloorPlan) => (f.to === 1 ? 'Ground floor' : f.from === f.to ? `Floor ${f.from}` : `Floors ${f.from}–${f.to}`);
