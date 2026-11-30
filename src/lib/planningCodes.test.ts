import { describe, expect, it } from 'vitest';
import { overlayCode, uniqueSorted, zoneCode } from './planningCodes';

describe('zone and overlay codes', () => {
  it('drops the schedule number from a zone code', () => {
    expect(zoneCode({ zone_code: 'GRZ1', zone_description: 'GENERAL RESIDENTIAL ZONE - SCHEDULE 1' })).toBe('GRZ');
    expect(zoneCode({ zone_code: 'CCZ2', zone_description: 'CAPITAL CITY ZONE - SCHEDULE 2' })).toBe('CCZ');
  });

  it('keeps digits that belong to the zone code itself', () => {
    expect(zoneCode({ zone_code: 'C1Z', zone_description: 'COMMERCIAL 1 ZONE' })).toBe('C1Z');
    expect(zoneCode({ zone_code: 'PUZ1', zone_description: 'PUBLIC USE ZONE - SERVICE AND UTILITY' })).toBe('PUZ1');
  });

  it('keeps R1Z-style codes even when a schedule exists', () => {
    expect(zoneCode({ zone_code: 'R1Z', zone_description: 'RESIDENTIAL 1 ZONE' })).toBe('R1Z');
  });

  it('returns null rather than inventing a code', () => {
    expect(zoneCode({})).toBeNull();
    expect(overlayCode({})).toBeNull();
  });

  it('uses the overlay scheme code, not the schedule code', () => {
    expect(overlayCode({ scheme_code: 'HO', zone_code: 'HO980' })).toBe('HO');
    expect(uniqueSorted(['PO', 'HO', 'HO', null])).toEqual(['HO', 'PO']);
  });
});
