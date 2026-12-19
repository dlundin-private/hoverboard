import { defineConfig } from '@playwright/test';

// Performance tests: build saved places in a real browser and check them against perf-budget.json.
export default defineConfig({
  testDir: 'tests',
  timeout: 180_000,
  workers: 1,
  reporter: [['list']],
  use: {
    viewport: { width: 1280, height: 720 },
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  webServer: { command: 'npx vite --port 5199 --strictPort --bypass-lock', url: 'http://localhost:5199/', reuseExistingServer: !process.env.CI, timeout: 60_000 },
});
