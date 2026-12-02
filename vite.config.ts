import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Windows Harness — frontend build (Phase D cutover-ready).
 *
 * root : public/
 * out  : dist/ui/ (bundled CSS + HTML + mirrored runtime js/, src/, vendor/ partials)
 */
const API_TARGET = process.env.HARNESS_DEV_TARGET || 'http://localhost:38888';
const PUBLIC_DIR = fileURLToPath(new URL('public', import.meta.url));
const DIST_UI_DIR = fileURLToPath(new URL('dist/ui', import.meta.url));

function mirrorRuntimePartialsPlugin() {
  return {
    name: 'mirror-runtime-partials',
    closeBundle() {
      for (const folder of ['js', 'src', 'vendor', 'images']) {
        const srcDir = path.join(PUBLIC_DIR, folder);
        const destDir = path.join(DIST_UI_DIR, folder);
        if (fs.existsSync(srcDir)) {
          fs.cpSync(srcDir, destDir, { recursive: true, force: true });
        }
      }
    },
  };
}

export default defineConfig({
  root: PUBLIC_DIR,
  base: '/',
  plugins: [mirrorRuntimePartialsPlugin()],
  build: {
    outDir: DIST_UI_DIR,
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true },
      '/chatbridge': { target: API_TARGET, changeOrigin: true },
      '/generated-images': { target: API_TARGET, changeOrigin: true },
      '/.harness': { target: API_TARGET, changeOrigin: true },
      '/healthz': { target: API_TARGET, changeOrigin: true },
    },
  },
});
