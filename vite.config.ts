import { defineConfig, type Plugin } from 'vitest/config';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { VitePWA } from 'vite-plugin-pwa';

// Dev server only: POST /__fixture/<name> saves a built place (the game's world data) to
// tests/fixtures/<name>.json, so the benchmark can rebuild it without any network.
function fixtureSaver(): Plugin {
  return {
    name: 'hk-fixture-saver',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__fixture/', (req, res) => {
        const name = (req.url || '').replace(/^\//, '');
        if (req.method !== 'POST' || !/^[a-z0-9-]{1,40}$/.test(name)) { res.statusCode = 400; res.end('bad'); return; }
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 60e6) req.destroy(); });
        req.on('end', () => {
          try { JSON.parse(body); } catch { res.statusCode = 400; res.end('not json'); return; }
          const dir = resolve(import.meta.dirname, 'tests/fixtures'); mkdirSync(dir, { recursive: true });
          writeFileSync(resolve(dir, name + '.json'), body); res.end('ok');
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    fixtureSaver(),
    // Installable app (home screen, full screen) that also starts offline: the game files are
    // precached by a service worker (Workbox). Map data is cached separately in IndexedDB.
    VitePWA({
      registerType: 'prompt',          // the game decides when to switch (only in the menu, never mid-ride)
      injectRegister: false,
      includeAssets: ['icons/apple-touch-icon.png', 'licenses.txt'],
      manifest: {
        name: 'Hoverklipp',
        short_name: 'Hoverklipp',
        description: 'Hoverboard med vassa kanter: klipp gräs, buskar, häckar och träd på riktiga platser.',
        lang: 'sv',
        start_url: './',
        scope: './',
        display: 'fullscreen',
        display_override: ['fullscreen', 'standalone'],
        orientation: 'any',
        background_color: '#12161c',
        theme_color: '#12161c',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,txt,wasm,webmanifest,gltf,bin,m4a,json}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,   // the physics engine is a large file
        navigateFallback: 'index.html',
        runtimeCaching: [
          { urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/, handler: 'CacheFirst',
            options: { cacheName: 'fonts', expiration: { maxEntries: 20, maxAgeSeconds: 365 * 24 * 3600 } } },
        ],
      },
    }),
  ],
  build: { chunkSizeWarningLimit: 3000 },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
