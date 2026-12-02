import { describe, expect, it } from 'vitest';
import type { Measure } from './measure';
import { SETBACK_RULES, assessSetback, type SetbackRule } from './rules';

const measure = (over: Partial<Measure> = {}): Measure => ({
  widthM: 10,
  lengthM: 10,
  segmentM: null,
  minBoundaryM: 4,
  within: true,
  outsideVertices: 0,
  maxOutsideM: 0,
  ...over,
});

const fake: SetbackRule = {
  id: 'test-rule',
  clause: 'Clause 55',
  buildingTypeIds: ['multi-storey-apartment'],
  zonePrefixes: ['GRZ'],
  minBoundaryM: 5,
  sourceUrl: 'https://example.test/',
};

describe('assessSetback', () => {
  it('ships with no invented setback numbers', () => {
    expect(SETBACK_RULES).toEqual([]);
  });

  it('says there is no rule when the table is empty', () => {
    expect(assessSetback({ buildingTypeId: 'multi-storey-apartment', zones: ['GRZ1'], measure: measure() })).toEqual({ state: 'no-rule' });
  });

  it('says there is no rule for an unmatched zone or building type', () => {
    expect(assessSetback({ buildingTypeId: 'multi-storey-apartment', zones: ['C1Z'], measure: measure() }, [fake])).toEqual({ state: 'no-rule' });
    expect(assessSetback({ buildingTypeId: 'other', zones: ['GRZ1'], measure: measure() }, [fake])).toEqual({ state: 'no-rule' });
  });

  it('needs the zone when a rule exists for the building type', () => {
    expect(assessSetback({ buildingTypeId: 'multi-storey-apartment', zones: null, measure: measure() }, [fake])).toEqual({ state: 'zone-unknown' });
  });

  it('compares the boundary distance with the rule and takes the strictest match', () => {
    const strict = { ...fake, id: 'strict', minBoundaryM: 9 };
    const input = { buildingTypeId: 'multi-storey-apartment', zones: ['GRZ1'] };
    expect(assessSetback({ ...input, measure: measure({ minBoundaryM: 6 }) }, [fake])).toMatchObject({ state: 'meets' });
    expect(assessSetback({ ...input, measure: measure({ minBoundaryM: 4 }) }, [fake])).toMatchObject({ state: 'too-close' });
    expect(assessSetback({ ...input, measure: measure({ minBoundaryM: 6 }) }, [fake, strict])).toMatchObject({ state: 'too-close', rule: { id: 'strict' } });
  });

  it('does not pass or fail an outline outside the parcel', () => {
    expect(assessSetback({ buildingTypeId: 'multi-storey-apartment', zones: ['GRZ1'], measure: measure({ within: false }) }, [fake])).toEqual({ state: 'outside' });
  });
});
