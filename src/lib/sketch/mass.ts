export const DEFAULT_STOREYS = 4;
export const DEFAULT_FLOOR_HEIGHT_M = 3;

export interface Suggestions {
  storeys: number;
  floorHeightM: number;
  trim: boolean;
  edited: { storeys: boolean; floorHeightM: boolean };
}

export const defaultSuggestions = (): Suggestions => ({
  storeys: DEFAULT_STOREYS,
  floorHeightM: DEFAULT_FLOOR_HEIGHT_M,
  trim: false,
  edited: { storeys: false, floorHeightM: false },
});

export const validStoreys = (n: number) => Number.isInteger(n) && n >= 1;
export const validFloorHeight = (n: number) => Number.isFinite(n) && n > 0;

export const parseNumber = (text: string): number => (text.trim() === '' ? NaN : Number(text));

export const totalHeightM = (storeys: number, floorHeightM: number) => storeys * floorHeightM;
export const gfaM2 = (footprintAreaM2: number, storeys: number) => footprintAreaM2 * storeys;
