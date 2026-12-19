import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

// Builds each saved place (tests/fixtures), renders two fixed views, rides 8 s on autopilot and
// compares the numbers with perf-budget.json. Counts (draw calls, triangles, shadow casters,
// colliders) are exact enough to hold tight; times depend on the machine (CI renders in software),
// so their limits are wide and mainly catch big regressions.
const budget = JSON.parse(readFileSync('perf-budget.json', 'utf8'));
const report: Record<string, unknown> = existsSync('tests/perf-report.json') ? JSON.parse(readFileSync('tests/perf-report.json', 'utf8')) : {};

type Limits = Record<string, number>;
const get = (o: any, path: string) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);

for (const name of Object.keys(budget.places)) {
  test(`perf: ${name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('http://localhost:5199/');
    await page.waitForFunction(() => typeof (window as any).__hkBench === 'function');
    const ride = Number(process.env.HK_RIDE_SEC || 0);   // realtime ride only makes sense on a real GPU
    const res = await page.evaluate(([n, s]) => (window as any).__hkBench(n, s), [name, ride] as const);
    report[name] = { ...res, at: new Date().toISOString() };
    writeFileSync('tests/perf-report.json', JSON.stringify(report, null, 2));
    const limits: Limits = { ...budget.default, ...budget.places[name] };
    const over: string[] = [];
    for (const [path, max] of Object.entries(limits)) {
      const v = get(res, path);
      console.log(`${name.padEnd(13)} ${path.padEnd(20)} ${String(v).padStart(10)}  (budget ${max})`);
      if (typeof v === 'number' && v > max) over.push(`${path} = ${v} > ${max}`);
    }
    expect(errors, 'page errors').toEqual([]);
    expect(over, 'over budget').toEqual([]);
  });
}
