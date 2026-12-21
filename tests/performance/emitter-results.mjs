import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const { scan, room } = argv[2] ? { room: read(join(argv[2], 'room.json')), scan: read(join(argv[2], 'scan.json')) }
  : read(new URL('./rendering-r3.4.json', import.meta.url));
const baseline = read(new URL('./rendering-r3.3.json', import.meta.url));
const modes = ['point', 'sphere', 'disk8', 'disk32'];
const radius = 0.1651;
const distances = [0.01, 0.05, radius, 0.5, 1, 2, 10];
const close = (a, b) => assert(Math.abs(a - b) <= Math.max(1e-4, b * 0.001), a + ' vs ' + b);

// Independently integrate a uniform, two-sided disk in polar coordinates.
// At normal incidence the receiver cosine and emitter cosine are both d / length.
// The axial lux integral is 2 / (d² + R²) for 4π lm. The specular integral
// below uses a white conductor (F=1), the same correlated Smith GGX as PBR.
function reference(roughness, rings, sectors) {
  const a2 = roughness ** 4;
  const g = c => Math.sqrt(a2 + (1 - a2) * c * c);
  const profile = new Float64Array(81);
  for (let i = 0; i < rings; i++) {
    const r = radius * Math.sqrt((i + 0.5) / rings);
    const nl = 1 / Math.sqrt(1 + r * r);
    const scale = nl ** 4 * a2 / (Math.PI * rings * sectors);
    for (let j = 0; j < profile.length; j++) {
      const angle = j * Math.PI / 720;
      const nv = Math.cos(angle);
      const weight = scale / (nl * g(nv) + nv * g(nl));
      const base = 2 + 2 * nv * nl;
      const delta = 2 * r * nl * Math.sin(angle);
      for (let k = 0; k < sectors; k++) {
        const nh2 = (nl + nv) ** 2 / (base + delta * Math.cos(2 * Math.PI * (k + 0.5) / sectors));
        profile[j] += weight / (1 + (a2 - 1) * nh2) ** 2;
      }
    }
  }
  return Array.from({ length: 161 }, (_, i) => profile[Math.abs(i - 80)]);
}

const profiles = {};
const rows = [];
for (const mode of modes) {
  close(scan[mode].flux, 4 * Math.PI);
  const { axial, edge } = scan[mode];
  assert.equal(axial.length, distances.length);
  assert.equal(edge.length, distances.length);
  distances.forEach((d, i) => {
    if (mode.startsWith('disk')) {
      close(edge[i], 0);
      // The GPU uses one midpoint per equal-area annulus, sampled on opposite sides.
      const rings = mode === 'disk8' ? 4 : 16;
      let sum = 0;
      for (let j = 0; j < rings; j++) {
        sum += 2 * d * d / (d * d + radius ** 2 * (j + 0.5) / rings) ** 2 / rings;
      }
      close(axial[i], sum);
      if (d >= 0.5) close(axial[i], 2 / (d * d + radius ** 2));
    } else {
      close(axial[i], 1 / Math.max(d, mode === 'point' ? 0.05 : radius) ** 2);
      close(edge[i], axial[i]);
    }
  });
  rows.push({ mode, ...Object.fromEntries(distances.map((d, i) => [d + ' m', axial[i]])) });
}
console.table(rows);
for (const [key, roughness] of [['smooth', 0.12], ['rough', 0.4]]) {
  const ref = reference(roughness, 1024, 128);
  profiles[key] = Object.fromEntries(modes.map(mode => [mode, scan[mode][key]]));
  profiles[key].reference = ref;
  reference(roughness, 512, 96).forEach((v, i) => close(v, ref[i]));
  const peak = mode => Math.max(...scan[mode][key]);
  close(peak('point'), 1 / (4 * Math.PI * roughness ** 4));
  close(peak('sphere'), 1 / (4 * Math.PI * (roughness ** 4 + radius ** 2 / 4)));
  if (key === 'smooth') {
    assert(peak('disk8') > peak('disk32') && peak('disk32') > ref[80]);
    assert(scan.disk32.smooth[80] < ref[80]);
  } else {
    close(peak('disk32'), ref[80]);
  }
  console.table([...modes, 'reference'].map(mode => {
    const profile = mode === 'reference' ? ref : scan[mode][key];
    assert.equal(profile.length, 161);
    assert(profile.every(x => Number.isFinite(x) && x >= 0));
    const peak = Math.max(...profile);
    const error = profile.reduce((sum, v, i) => sum + Math.abs(v - ref[i]), 0) / ref.reduce((a, b) => a + b);
    return { mode, roughness, center: profile[80], peak, peakAngle: (profile.indexOf(peak) - 80) / 4,
      relativeL1: +error.toFixed(4) };
  }));
}
assert.deepEqual(room.projects, baseline.projects);
for (const i of [1, 2, 3]) {
  assert.equal(room.hashes['point-' + i], baseline.trials[0].hashes['physical-' + i]);
  assert.equal(new Set([...modes, 'vertical'].map(mode => room.hashes[mode + '-' + i])).size, 5);
  assert(room.views['disk32-' + i].vsEight.changed > 0);
}
assert.equal(room.timings.length, 6);
console.table(room.timings.map(({ name, reverse, ...samples }) => {
  for (const mode of modes) assert.equal(samples[mode].samples, 21);
  return { name, reverse, ...Object.fromEntries(modes.map(m => [m, samples[m].p95Ms])) };
}));
if (argv[2]) {
  const html = readFileSync(new URL('./emitter-review.html', import.meta.url), 'utf8');
  writeFileSync(join(argv[2], 'index.html'), html.replace('/*PROFILES*/ {}', JSON.stringify(profiles)));
}
