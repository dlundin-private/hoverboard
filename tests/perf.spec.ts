import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';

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
    // warm-up build first: on CI the shaders compile in software and the first build would mostly measure that
    await page.evaluate((n) => (window as any).__hkBench(n, 0, 10), name);
    const ride = Number(process.env.HK_RIDE_SEC || 0);   // realtime ride only makes sense on a real GPU
    const res = await page.evaluate(([n, s]) => (window as any).__hkBench(n, s), [name, ride] as const);
    report[name] = { ...res, at: new Date().toISOString() };
    writeFileSync('tests/perf-report.json', JSON.stringify(report, null, 2));
    const limits: Limits = { ...budget.default, ...budget.places[name] };
    const over: string[] = [];
    const rows: string[] = [];
    for (const [path, max] of Object.entries(limits)) {
      const v = get(res, path);
      console.log(`${name.padEnd(13)} ${path.padEnd(20)} ${String(v).padStart(10)}  (budget ${max})`);
      const bad = typeof v === 'number' && v > max;
      if (bad) over.push(`${path} = ${v} > ${max}`);
      rows.push(`| ${name} | ${path} | ${v} | ${max} | ${bad ? 'OVER' : 'ok'} |`);
    }
    // In GitHub Actions: a table on the run's summary page and an annotation per breach (both visible without signing in)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### Performance: ${name}\n| place | metric | value | budget | |\n|---|---|---|---|---|\n${rows.join('\n')}\n`);
    if (process.env.GITHUB_ACTIONS) for (const o of over) console.log(`::error title=Performance budget (${name})::${o}`);
    expect(errors, 'page errors').toEqual([]);
    expect(over, 'over budget').toEqual([]);
  });
}
