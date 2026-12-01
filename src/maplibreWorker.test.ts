import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, loadConfigFromFile } from 'vite';
import { describe, expect, it } from 'vitest';
import { MAPLIBRE_WORKER } from '../vite.config';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('maplibre worker in production build', () => {
  it('emits maplibre-gl-worker.mjs beside the map chunk, as JS not HTML', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'parti-worker-'));
    try {
      const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, join(ROOT, 'vite.config.ts'));
      if (!loaded) throw new Error('vite.config.ts did not load');
      await build({
        configFile: false,
        root: ROOT,
        ...loaded.config,
        logLevel: 'error',
        build: { ...loaded.config.build, outDir, emptyOutDir: true },
      });
      const index = readFileSync(join(outDir, 'index.html'), 'utf8');
      const jsHref = index.match(/src="([^"]+\.js)"/)?.[1];
      expect(jsHref).toBeTruthy();
      const jsPath = join(outDir, jsHref!.replace(/^\/parti\//, ''));
      const js = readFileSync(jsPath, 'utf8');
      expect(js).toContain(MAPLIBRE_WORKER);
      const workerUrl = new URL(MAPLIBRE_WORKER, pathToFileURL(jsPath)).pathname;
      const worker = readFileSync(workerUrl, 'utf8');
      expect(worker.trimStart().startsWith('<')).toBe(false);
      expect(worker).toContain('MapLibre GL JS');
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 60_000);
});
