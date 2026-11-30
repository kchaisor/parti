import { describe, expect, it } from 'vitest';
import { addressWhere } from './addressQuery';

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
