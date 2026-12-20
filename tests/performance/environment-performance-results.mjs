// Pass a fresh output directory, or verify the archived measurements offline.
import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = name => JSON.parse(readFileSync(name, 'utf8'));
const archive = version => read(new URL('./rendering-r2.8.' + version + '.json', import.meta.url));
const report = name => argv[2] ? read(join(argv[2], name + '.json')) : archive('2-' + name);
const baseline = archive(0).baseline;
const visual = archive(1);
const { projects, trials } = report('playback');
const lifetime = report('lifetime');
assert.deepEqual(projects, lifetime.projects);
for (const [id, project] of Object.entries(visual.projects)) assert.deepEqual(projects[id], project);
assert.equal(trials.length, 8);
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return +((sorted[1] + sorted[2]) / 2).toFixed(3);
};
const rows = [];
for (const [group, modes] of [['global', ['direct', 'hdr']], ['probe', ['saved', 'local']]]) {
  const runs = trials.filter(t => t.group === group);
  assert.deepEqual(runs.map(t => [t.frames, t.reverse]), [[180, false], [180, true], [360, false], [360, true]]);
  for (const t of runs) {
    assert.equal(t.adapter, trials[0].adapter);
    assert.equal(t.product, trials[0].product);
    assert.deepEqual(t.cameras, baseline.cameras);
    assert.equal(t.batches, baseline.batches);
    const keys = (t.reverse ? [3, 2, 1] : [1, 2, 3]).flatMap(i =>
      (t.reverse ? [...modes].reverse() : modes).map(mode => mode + '-' + i));
    assert.deepEqual(Object.keys(t.views), keys);
    for (const key of keys) {
      const v = t.views[key];
      const expected = key.replace(/^(direct|saved)/, 'global');
      assert.equal(t.hashes[key], visual.reviews.saved.hashes[expected]);
      assert.deepEqual(v.writes, baseline.writes['direct-' + key.at(-1)]);
      assert.equal(v.resident, baseline.residentBytes + (key.startsWith('local') ? 4194320 : 0));
      assert.equal(v.playback.host.samples, t.frames);
      assert.equal(v.playback.interval.samples, t.frames);
      for (const pair of [v.gpu, ...Object.values(v.passes)]) {
        assert(pair.length === 2 && pair[0] >= 0 && pair[1] >= pair[0]);
      }
    }
  }
  for (const mode of modes) {
    for (const i of [1, 2, 3]) {
      const views = runs.map(t => t.views[mode + '-' + i]);
      const costs = views.map((v, j) => v.gpu[1] - runs[j].views[modes[0] + '-' + i].gpu[1]);
      const max = fn => Math.max(...views.map(fn));
      rows.push({ mode, i, gpu: median(views.map(v => v.gpu[1])), delta: median(costs),
        aboveTwo: costs.filter(c => c > 2).length, worst: max(v => v.gpu[1]),
        misses: views.filter(v => v.gpu[1] > 16.67).length,
        lighting: median(views.map(v => v.passes['Deferred lighting'][1])),
        host: max(v => v.playback.host.p95Ms), interval: max(v => v.playback.interval.p95Ms),
        late: views.reduce((n, v) => n + v.playback.over25ms, 0),
        latePct: +max(v => 100 * v.playback.over25ms / v.playback.interval.samples).toFixed(2),
        shortDrain: Math.max(...views.slice(0, 2).map(v => v.playback.drainMs)),
        longDrain: Math.max(...views.slice(2).map(v => v.playback.drainMs)) });
    }
  }
}
console.table(rows);
const { room, preview } = lifetime;
assert.equal(room.batches, baseline.batches);
for (const report of [room, preview]) {
  assert.equal(report.product, trials[0].product);
  assert.equal(report.adapter, trials[0].adapter);
}
for (const i of [1, 2, 3]) {
  assert.equal(room.hashes['direct-' + i], baseline.captures['direct-' + i]);
  assert.deepEqual(room.writes['direct-' + i], baseline.writes['direct-' + i]);
}
for (const key of ['unassigned', 'saved', 'hdr', 'rotation', 'intensity', 'probe']) {
  const { host, delta } = room.timing[key];
  assert.equal(host.samples, 180);
  assert.equal(delta.writes, ['rotation', 'intensity'].includes(key) ? host.samples : 0);
  for (const [name, value] of Object.entries(delta)) if (name !== 'writes') assert.equal(value, 0, name);
}
assert.equal(room.captures.length, 7);
for (const capture of room.captures) {
  assert.equal(capture.facesMs.length, 6);
  assert(capture.captureMs >= capture.submitMs && capture.filterMs > 0);
}
assert.equal(room.assignments.length, 3);
assert.equal(room.counts.downloads, room.assignments.length);
assert.equal(room.counts.uploads, room.assignments.length);
assert.equal(room.counts.uniforms, room.assignments.length);
for (const key of ['lookups', 'downloads', 'uploads', 'pipelines', 'uniforms', 'filters', 'specularMips']) {
  assert.equal(room.memory.empty[key], 0, key);
}
assert.equal(room.memory.empty.allocatedBytes, 0);
assert.equal(room.memory.global.residentBytes, baseline.residentBytes);
assert.equal(room.memory.local.residentBytes, baseline.residentBytes + 4194320);
assert.equal(room.memory.shared.residentBytes, baseline.residentBytes);
assert(room.memory.local.peakBytes <= 64 * 1024 ** 2);
assert.equal(room.memory.released.allocatedBytes, 256 * 256 * 4);
assert.equal(room.counts.uniforms, room.counts.destroyed);
for (const key of ['downloads', 'decodes', 'uploads', 'conversions']) assert.equal(preview.counts[key], 12);
assert.equal(preview.counts.destroyed, preview.counts.buffers + preview.counts.textures);
assert.equal(preview.idleFrames, 0);
assert.equal(preview.usage.allocatedBytes, 0);
