import { defineConfig, type Plugin } from 'vitest/config';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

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
  plugins: [fixtureSaver()],
  build: { chunkSizeWarningLimit: 3000 },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
