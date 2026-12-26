export const DEFAULT_STOREYS = 4;
export const DEFAULT_FLOOR_HEIGHT_M = 3;

export interface Suggestions {
  storeys: number;
  floorHeightM: number;
  trim: boolean;
  /** The height was drawn in a 3D sketch, not assumed. */
  drawn?: boolean;
  edited: { storeys: boolean; floorHeightM: boolean };
}

export const defaultSuggestions = (storeys: number = DEFAULT_STOREYS): Suggestions => ({
  storeys,
  floorHeightM: DEFAULT_FLOOR_HEIGHT_M,
  trim: false,
  edited: { storeys: false, floorHeightM: false },
});

export const validStoreys = (n: number) => Number.isInteger(n) && n >= 1;
export const validFloorHeight = (n: number) => Number.isFinite(n) && n > 0;

export const parseNumber = (text: string): number => (text.trim() === '' ? NaN : Number(text));

export const totalHeightM = (storeys: number, floorHeightM: number) => storeys * floorHeightM;
export const gfaM2 = (footprintAreaM2: number, storeys: number) => footprintAreaM2 * storeys;

export const MASS_STOREY_GAP_M = 0;
export const MASS_STOREY_GAP_MAX_FRACTION = 0.2;

export interface StoreyBlock {
  base: number;
  height: number;
  tone: 0 | 1;
}

export function storeyBlocks(storeys: number, floorHeightM: number, gapM: number = MASS_STOREY_GAP_M): StoreyBlock[] {
  if (!validStoreys(storeys) || !validFloorHeight(floorHeightM)) return [];
  const gap = Math.max(0, Math.min(gapM, MASS_STOREY_GAP_MAX_FRACTION * floorHeightM));
  return Array.from({ length: storeys }, (_, i) => ({
    base: i * floorHeightM,
    height: (i + 1) * floorHeightM - gap,
    tone: (i % 2) as 0 | 1,
  }));
}

export const topStoreyTone = (storeys: number): 0 | 1 => ((storeys - 1) % 2) as 0 | 1;
