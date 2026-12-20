import assert from 'node:assert/strict';
import test from 'node:test';
import { Photometry, temperatureRGB } from '../../src/Renderer/Photometry.ts';

test('temperature stays in gamut at unit luminance across the supported domain', () => {
  const rgb = [];
  for (let k = 1000; k <= 40000; k += 10) {
    temperatureRGB(k, rgb);
    const [r, g, b] = rgb;
    assert.ok(Math.min(r, g, b) >= 0);
    assert.ok(Math.abs(r * 0.2126 + g * 0.7152 + b * 0.0722 - 1) < 1e-10);
  }
  temperatureRGB(3000, rgb);
  assert.ok(Math.abs(rgb[0] - 1.7667) < 0.001 && Math.abs(rgb[2] - 0.2726) < 0.001);
});

test('integrated spot flux is conserved before range cutoff for hard and soft cones', () => {
  const cache = new Photometry();
  const p = { lightingMode: 'Physical', lightType: 'spot', luminousFlux: 800, sourceRadius: 0 };
  for (const [inner, outer] of [[0, 1], [60, 60], [30, 60], [90, 10], [20, 179]]) {
    p.spotInnerAngle = inner;
    p.spotOuterAngle = outer;
    const { color, innerCosine: a, outerCosine: b } = cache.update(p, [1, 1, 1, 0.5]);
    assert.equal(color[3], 0.5);
    const step = outer * Math.PI / 360 / 10000;
    let flux = 0;
    for (let i = 0; i < 10000; i++) {
      const theta = (i + 0.5) * step;
      const t = a === b ? 1 : Math.min(1, (Math.cos(theta) - b) / (a - b));
      flux += 2 * Math.PI * Math.sin(theta) * step * t * t * (3 - 2 * t) * color[0] * 100;
    }
    assert.ok(Math.abs(flux - 800) < 0.001);
    if (inner === 60) assert.ok(Math.abs(8 / color[0] - 0.841787) < 1e-6);
  }
});
