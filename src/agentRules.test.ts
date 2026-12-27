import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const SRC = __dirname;

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const sourceFiles = walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !/test(Geo|Shapes)\.ts$/.test(f));

const ALLOWED_DEPS = ['maplibre-gl', 'react', 'react-dom'];
const ALLOWED_DEV_DEPS = ['@types/node', '@types/react', '@types/react-dom', '@vitejs/plugin-react', 'jsdom', 'typescript', 'vite', 'vitest'];

const ALLOWED_HOSTS = new Set([
  'services-ap1.arcgis.com',
  'tiles.openfreemap.org',
  'planning-schemes.app.planning.vic.gov.au',
  'www.w3.org',
]);

describe('repo rules enforced as tests', () => {
  it('adds no npm package without Kelvin\'s go', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const deps = Object.keys(pkg.dependencies ?? {}).sort();
    const devDeps = Object.keys(pkg.devDependencies ?? {}).sort();
    expect(deps, 'New dependency: ask Kelvin first, then add it to ALLOWED_DEPS in src/agentRules.test.ts').toEqual([...ALLOWED_DEPS].sort());
    expect(devDeps, 'New devDependency: ask Kelvin first, then add it to ALLOWED_DEV_DEPS in src/agentRules.test.ts').toEqual([...ALLOWED_DEV_DEPS].sort());
  });

  it('keeps src TypeScript only', () => {
    const js = walk(SRC).filter((f) => /\.(js|jsx|mjs|cjs)$/.test(f)).map((f) => relative(ROOT, f));
    expect(js, 'Write these in TypeScript (.ts/.tsx)').toEqual([]);
  });

  it('only talks to free, allowed hosts: Vicmap ArcGIS, OpenFreeMap, planning-scheme links (no paid basemaps)', () => {
    const offenders = sourceFiles.flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/https?:\/\/([a-zA-Z0-9.-]+)/g)]
        .filter((m) => !ALLOWED_HOSTS.has(m[1]))
        .map((m) => `${relative(ROOT, f)}: ${m[1]}`),
    );
    expect(offenders, 'Unapproved host. Paid basemaps/aerials are out; new data sources need Kelvin\'s go and an ALLOWED_HOSTS entry').toEqual([]);
  });

  it('never fetches PDFs (no VicPlan report scraping)', () => {
    const offenders = sourceFiles.filter((f) => /https?:\/\/[^'"`\s]*\.pdf/i.test(readFileSync(f, 'utf8'))).map((f) => relative(ROOT, f));
    expect(offenders, 'Do not scrape VicPlan PDF reports; use Vicmap Planning codes only').toEqual([]);
  });

  it('credits the State of Victoria (CC BY 4.0) on the map and in the footer', () => {
    for (const file of ['useParcelMap.ts', 'App.tsx']) {
      const text = readFileSync(join(SRC, file), 'utf8');
      expect(text, `${file} must credit Vicmap data © State of Victoria`).toContain('© State of Victoria');
      expect(text, `${file} must name the CC BY 4.0 licence`).toContain('CC BY 4.0');
      expect(text, `${file} must credit the City of Melbourne for its building heights`).toContain('© City of Melbourne');
    }
  });

  it('keeps CLAUDE.md short: rules that a check can catch belong in tests', () => {
    expect(readFileSync(join(ROOT, 'CLAUDE.md')).byteLength).toBeLessThanOrEqual(700);
  });
});
