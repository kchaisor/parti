export type BuildingKind = 'apartments' | 'townhouses' | 'house';

export interface BuildingType {
  id: string;
  label: string;
  kind: BuildingKind;
  /** Starting guess, not a planning figure. */
  storeys: number;
}

export const BUILDING_TYPES: readonly BuildingType[] = [
  { id: 'multi-storey-apartment', label: 'Multi-storey apartment', kind: 'apartments', storeys: 4 },
  { id: 'townhouses', label: 'Townhouses', kind: 'townhouses', storeys: 2 },
  { id: 'house', label: 'House', kind: 'house', storeys: 2 },
];

export function findBuildingType(id: string): BuildingType | undefined {
  return BUILDING_TYPES.find((t) => t.id === id);
}
