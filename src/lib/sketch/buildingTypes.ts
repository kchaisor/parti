export interface BuildingType {
  id: string;
  label: string;
}

export const BUILDING_TYPES: readonly BuildingType[] = [{ id: 'multi-storey-apartment', label: 'Multi-storey apartment' }];

export function findBuildingType(id: string): BuildingType | undefined {
  return BUILDING_TYPES.find((t) => t.id === id);
}
