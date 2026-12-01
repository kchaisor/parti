/// <reference types="vitest/config" />
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

export const MAPLIBRE_WORKER = 'maplibre-gl-worker.mjs';

export function maplibreWorkerPlugin(): Plugin {
  const from = join(dirname(fileURLToPath(import.meta.url)), 'node_modules/maplibre-gl/dist', MAPLIBRE_WORKER);
  return {
    name: 'maplibre-worker',
    writeBundle(options, bundle) {
      if (!options.dir) throw new Error('maplibre worker: build has no output dir');
      if (!existsSync(from)) throw new Error(`maplibre worker source missing: ${from}`);
      const chunk = Object.values(bundle).find(
        (item) => item.type === 'chunk' && item.code.includes(MAPLIBRE_WORKER),
      );
      if (!chunk || chunk.type !== 'chunk') {
        throw new Error(`maplibre worker: no bundle chunk references ${MAPLIBRE_WORKER}`);
      }
      copyFileSync(from, join(options.dir, dirname(chunk.fileName), MAPLIBRE_WORKER));
    },
  };
}

export default defineConfig({
  base: '/parti/',
  plugins: [react(), maplibreWorkerPlugin()],
  optimizeDeps: { exclude: ['maplibre-gl'] },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
