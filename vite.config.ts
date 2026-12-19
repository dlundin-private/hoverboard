import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 3000 },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
