import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const balance = argv.includes('--balance');
const tone = balance || argv.includes('--tone');
const dir = argv.slice(2).find(arg => !arg.startsWith('--'));
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const baseline = read(new URL('./rendering-r4.1.json', import.meta.url));
const exposed = tone && read(new URL('./rendering-r4.2.json', import.meta.url)).trials[0];
const mapped = balance && read(new URL('./rendering-r4.3.json', import.meta.url));
const archive = balance ? './rendering-r4.4.json' : tone ? './rendering-r4.3.json' : './rendering-r4.2.json';
const { projects, trials, linearEdits } = dir ? {
  ...read(join(dir, 'playback.json')), linearEdits: read(join(dir, 'linear-edits.json')),
} : read(new URL(archive, import.meta.url));
assert.deepEqual(projects, baseline.projects);
const controls = baseline.trials.filter(t => t.group === 'linear');
const legacy = baseline.trials.find(t => t.group === 'physical');
assert.equal(trials.length, controls.length);
const rows = [];
for (const [i, trial] of trials.entries()) {
  const previous = controls[i];
  assert.equal(trial.group, balance ? 'balance' : tone ? 'tone' : 'exposure');
  for (const field of ['frames', 'reverse', 'cameras', 'batches']) assert.deepEqual(trial[field], previous[field]);
  const { frames, reverse, hashes } = trial;
  assert.deepEqual(hashes, trials[0].hashes);
  for (const [key, control] of Object.entries(previous.views)) {
    assert.equal(hashes['legacy-' + key], legacy.hashes[key]);
    assert.equal(hashes['neutral-' + key], previous.hashes[key]);
    if (tone) assert.equal(hashes['exposure-' + key], exposed.hashes[key]);
    const controlHash = balance ? mapped.trials[i].hashes[key] : previous.hashes[key];
    if (balance) assert.equal(hashes['tone-' + key], controlHash);
    assert(hashes[key] && hashes[key] !== controlHash);
    const { edit, writes, playback, resident, gpu } = trial.views[key];
    assert.deepEqual(writes, control.writes);
    const bytes = balance ? 48 : tone ? 0 : 16;
    assert.deepEqual(edit, bytes ? {
      ...writes, bufferWrites: writes.bufferWrites + 1, bufferBytes: writes.bufferBytes + bytes,
    } : writes);
    assert.equal(resident, control.resident);
    assert.equal(playback.host.samples, frames);
    assert.equal(playback.interval.samples, frames);
    const host = playback.host.p95Ms, interval = playback.interval.p95Ms;
    const prior = balance ? mapped.trials[i].views[key] : control;
    rows.push({ frames, reverse, key, gpu: gpu[1], delta: +(gpu[1] - prior.gpu[1]).toFixed(3),
      host, interval, slow: playback.over25ms, drain: playback.drainMs,
      miss: gpu[1] > 16.67 || host > 5 || interval > 17 || playback.over25ms > frames * 0.01 });
  }
}
console.table(rows);
assert.deepEqual(linearEdits.comparisons, baseline.linearEdits.comparisons);
console.table(['stationary', 'moving'].map(key => {
  const { timing, layers, writes, playback } = linearEdits[key];
  assert.deepEqual(layers, baseline.linearEdits[key].layers);
  assert.deepEqual(writes, baseline.linearEdits[key].writes);
  assert.equal(timing.samples, 21);
  assert.equal(playback.interval.samples, 180);
  return { key, draws: writes.draws, layers: layers.length, gpu: timing.p95Ms, host: playback.host.p95Ms };
}));
