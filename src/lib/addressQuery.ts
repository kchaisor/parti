const ROAD_TYPES = new Set([
  'STREET', 'ST', 'ROAD', 'RD', 'AVENUE', 'AVE', 'DRIVE', 'DR', 'LANE', 'LN', 'COURT', 'CT',
  'PLACE', 'PL', 'CRESCENT', 'CRES', 'TERRACE', 'TCE', 'PARADE', 'PDE', 'HIGHWAY', 'HWY',
  'BOULEVARD', 'BVD', 'CLOSE', 'CL', 'GROVE', 'GR', 'WAY',
]);
const MAX_CANDIDATES = 8;

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function addressWhere(input: string): string | null {
  const tokens = input
    .toUpperCase()
    .replace(/[^A-Z0-9 '-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length && /^\d{4}$/.test(tokens[tokens.length - 1])) tokens.pop();

  let house: number | null = null;
  const head = tokens[0]?.match(/^(\d+)[A-Z]?(?:-\d+[A-Z]?)?$/);
  if (head) {
    house = Number(head[1]);
    tokens.shift();
  }
  if (tokens.length < 2) return null;

  const clauses = new Set<string>();
  for (let i = 1; i < tokens.length; i++) {
    const road = tokens.slice(0, i);
    const locality = tokens.slice(i).join(' ');
    const roadVariants = [road.join(' ')];
    if (road.length > 1 && ROAD_TYPES.has(road[road.length - 1])) roadVariants.push(road.slice(0, -1).join(' '));
    for (const r of roadVariants) {
      const parts = [`road_name=${quote(r)}`, `locality_name=${quote(locality)}`];
      if (house !== null) parts.push(`house_number_1=${house}`);
      clauses.add(`(${parts.join(' AND ')})`);
    }
  }
  const list = [...clauses].slice(0, MAX_CANDIDATES);
  return list.join(' OR ');
}

export function shouldSearch(text: string, pickedLabel: string | null): boolean {
  return text !== pickedLabel && addressWhere(text) !== null;
}
