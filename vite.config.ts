import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

/**
 * Windows Harness — frontend build (Phase 0 scaffold).
 *
 * root : public/  (the current SPA; still classic <script> partials)
 * out : dist/ui/  (built assets; NOT yet served by Express — T0.2 swaps
 *        `server/app.js` static serving to this dir once the build is proven)
 *
 * The Vite dev server proxies the Express REST/WS API (`:38888`) and the
 * static proxy endpoints so `npm run dev:ui` can be used for UI work. Note the
 * app's WebSocket connects to the page origin root (`ws://host`), so full HMR
 * WS parity is completed during T1.3 (worker bus) — until then the primary
 * run path remains `npm start` on Express.
 */
const API_TARGET = process.env.HARNESS_DEV_TARGET || 'http://localhost:38888';

export default defineConfig({
  root: fileURLToPath(new URL('public', import.meta.url)),
  base: '/',
  build: {
    outDir: fileURLToPath(new URL('dist/ui', import.meta.url)),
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
