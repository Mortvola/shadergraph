// R2.7.0 planning estimates from the archived study. No GPU or editor connection.
import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { mat4, quat, vec4 } from 'wgpu-matrix';

const archive = suffix => JSON.parse(readFileSync(new URL(
  './rendering-r2.6.8.4' + suffix + '.json', import.meta.url), 'utf8'));
const { trials } = archive('');
const { moving } = archive('-edits');
const width = 1400, height = 1050;

// Project the front face of the 6 mm insert, before frame occlusion. Camera and
// mirror coordinates share the same translated room root, so it cancels out.
function footprint({ translate, rotate, fieldOfView }) {
  const pose = mat4.setTranslation(mat4.fromQuat(quat.fromEuler(...rotate, 'xyz')), translate);
  const projection = mat4.perspective(fieldOfView * Math.PI / 180, width / height, 0.1, 1000);
  const vp = mat4.multiply(projection, mat4.inverse(pose));
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
    vec4.transformMat4([1.0272 + x * 0.657 / 2, 1.644 + y * 0.821 / 2, 3.1057 - 0.026 - 0.003, 1], vp));
  // These saved poses are either fully rejected or fully contained. A general
  // implementation must clip a straddling polygon before perspective division.
  const planes = corners.map(([x, y, z, w]) => [w + x, w - x, w + y, w - y, z, w - z]);
  if (planes[0].some((_, i) => planes.every(p => p[i] < 0))) return null;
  assert(planes.every(p => p.every(d => d >= 0)), 'Unexpected partial mirror');
  const pixels = corners.map(([x, y, , w]) => [(1 + x / w) * width / 2, (1 - y / w) * height / 2]);
  const span = axis => {
    const values = pixels.map(p => p[axis]);
    return Math.ceil(Math.max(...values) - Math.min(...values));
  };
  const area = Math.abs(pixels.reduce((sum, [x, y], i) => {
    const [u, v] = pixels[(i + 1) % pixels.length];
    return sum + x * v - y * u;
  }, 0)) / 2;
  return { width: span(0), height: span(1), pixels: Math.round(area),
    percent: +(100 * area / width / height).toFixed(2) };
}

const mirror = trials[0].cameras.map(footprint);
assert.deepEqual(mirror.slice(0, 2), [null, null]);
assert(mirror[2].width <= 192 && mirror[2].height <= 240);
const steadyLimit = 24 * 1024 ** 2;
const peakLimit = 64 * 1024 ** 2;
const steady = Math.max(...trials.map(t => t.base + t.probeResidentBytes));
const peak = Math.max(...trials.map(t => t.peak));
const planar = 192 * 240 * (44 + 8);
const ssr = Math.ceil(width / 2) * Math.ceil(height / 2) * 8;
for (const bytes of [planar, ssr]) {
  assert(steady + bytes < steadyLimit);
  assert(peak + 2 * bytes < peakLimit);
}
assert(steady + planar + ssr > steadyLimit);
function headroom(mode) {
  const samples = trials.flatMap(t => [1, 2, 3].map(i => t.views[mode + '-' + i].timing.p95Ms));
  return +(16.67 - Math.max(...samples)).toFixed(3);
}
const headroomMs = { global: headroom('global'), local: headroom('local'),
  moving: +(16.67 - moving.timing.p95Ms).toFixed(3) };
assert(Math.min(...Object.values(headroomMs)) >= 0.5, 'Revisit the proposed GPU allowance');
console.log(JSON.stringify({ mirror, headroomMs, bytes: { steady, peak, planar, ssr,
  remainingPlanar: steadyLimit - steady - planar, remainingSsr: steadyLimit - steady - ssr } }, null, 2));
