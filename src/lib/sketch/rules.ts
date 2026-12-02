import { PLANNING_SCHEMES_URL } from '../planningLinks';
import type { Measure } from './measure';

export interface SetbackRule {
  id: string;
  clause: 'Clause 55' | 'Clause 57';
  buildingTypeIds: string[];
  zonePrefixes: string[];
  minBoundaryM: number;
  sourceUrl: string;
}

export type SetbackFlag =
  | { state: 'no-rule' }
  | { state: 'zone-unknown' }
  | { state: 'outside' }
  | { state: 'meets' | 'too-close'; rule: SetbackRule };

export const SETBACK_RULES: readonly SetbackRule[] = [];

export const SETBACK_RULES_SOURCE = PLANNING_SCHEMES_URL;

export function assessSetback(
  input: { buildingTypeId: string; zones: string[] | null; measure: Measure },
  rules: readonly SetbackRule[] = SETBACK_RULES,
): SetbackFlag {
  const forType = rules.filter((r) => r.buildingTypeIds.includes(input.buildingTypeId));
  if (forType.length === 0) return { state: 'no-rule' };
  if (input.zones === null) return { state: 'zone-unknown' };
  const zones = input.zones;
  const matching = forType.filter((r) => zones.some((z) => r.zonePrefixes.some((prefix) => z.startsWith(prefix))));
  if (matching.length === 0) return { state: 'no-rule' };
  if (!input.measure.within) return { state: 'outside' };
  const rule = matching.reduce((a, b) => (b.minBoundaryM > a.minBoundaryM ? b : a));
  return { state: input.measure.minBoundaryM >= rule.minBoundaryM ? 'meets' : 'too-close', rule };
}
