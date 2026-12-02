import { describe, expect, it } from 'vitest';
import { addressWhere, shouldSearch } from './addressQuery';

describe('addressWhere', () => {
  it('matches number, road and suburb with equality filters, dropping the road type', () => {
    const where = addressWhere('101 Brunswick Street Fitzroy')!;
    expect(where).toContain("(road_name='BRUNSWICK' AND locality_name='FITZROY' AND house_number_1=101)");
    expect(where).toContain("(road_name='BRUNSWICK STREET' AND locality_name='FITZROY' AND house_number_1=101)");
  });

  it('handles multi-word suburbs and a trailing postcode', () => {
    const where = addressWhere('12 Brunswick St West Footscray 3012')!;
    expect(where).toContain("road_name='BRUNSWICK' AND locality_name='WEST FOOTSCRAY' AND house_number_1=12");
  });

  it('searches the whole street when there is no house number', () => {
    expect(addressWhere('Brunswick Street Fitzroy')).not.toContain('house_number_1');
  });

  it('refuses input without a street and a suburb', () => {
    expect(addressWhere('')).toBeNull();
    expect(addressWhere('12')).toBeNull();
    expect(addressWhere('12 Brunswick')).toBeNull();
  });

  it('escapes quotes and drops SQL-significant characters', () => {
    const where = addressWhere("1 O'Connell Street; DROP Fitzroy %")!;
    expect(where).not.toMatch(/[;%]/);
    expect(where).toContain("'O''CONNELL'");
  });
});

describe('shouldSearch', () => {
  it('searches typed text that makes a query', () => {
    expect(shouldSearch('101 Brunswick Street Fitzroy', null)).toBe(true);
  });

  it('does not search the label just picked from the list', () => {
    const label = '101 BRUNSWICK STREET, FITZROY VIC 3065';
    expect(addressWhere(label)).not.toBeNull();
    expect(shouldSearch(label, label)).toBe(false);
  });

  it('searches again once the text differs from the picked label', () => {
    expect(shouldSearch('101 BRUNSWICK STREET, FITZROY VIC 3066', '101 BRUNSWICK STREET, FITZROY VIC 3065')).toBe(true);
  });

  it('does not search text that is not a query', () => {
    expect(shouldSearch('12', null)).toBe(false);
  });
});
