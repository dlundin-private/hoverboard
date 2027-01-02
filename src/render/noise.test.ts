import { expect, test } from 'vitest';
import { makeNoise, makeHills } from './noise.js';

test('noise is repeatable, seeded and tiles', () => {
  const a = makeNoise(5), b = makeNoise(5), c = makeNoise(6);
  expect(a.fbm(3.3, 8.1, 3)).toBe(b.fbm(3.3, 8.1, 3));
  expect(a.fbm(3.3, 8.1, 3)).not.toBe(c.fbm(3.3, 8.1, 3));
  expect(a.fbm(0.4, 2.6, 3, 0.5, 8)).toBeCloseTo(a.fbm(8.4, 10.6, 3, 0.5, 8), 6);
});

test('hills: rideable for many seeds, flat start, lake below its banks', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const { h, lake } = makeHills(seed, 360); let steep = 0, lo = 1e9, hi = -1e9;
    for (let x = -360; x <= 360; x += 6) for (let z = -360; z <= 360; z += 6) {
      const y = h(x, z); lo = Math.min(lo, y); hi = Math.max(hi, y);
      steep = Math.max(steep, Math.hypot(h(x + 6, z) - y, h(x, z + 6) - y) / 6);
      if (Math.hypot(x - lake.x, z - lake.z) < 150) expect(y).toBeGreaterThanOrEqual(lake.y - 1e-6);
    }
    expect(steep, 'seed ' + seed).toBeLessThan(0.75); expect(hi - lo).toBeGreaterThan(9);
    expect(Math.abs(h(0, 5))).toBe(0); expect(h(lake.x, lake.z)).toBeCloseTo(lake.y, 6);
  }
});
