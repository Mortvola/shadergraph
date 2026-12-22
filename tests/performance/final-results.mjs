import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { checkTrial, modes } from './final-checks.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const [directory, destination] = argv.slice(2);
const read = path => JSON.parse(readFileSync(path));
const local = path => new URL(path, import.meta.url);
const archive = local('rendering-r8.6.json');
const baseline = read(local('rendering-r8.5.json'));
const report = directory ? { cpu: cpus()[0].model, memory: totalmem(), trials: [] } : read(archive);
const rows = [];
let index = 0;
for (const reverse of [false, true]) {
  const order = reverse ? modes.toReversed() : modes;
  for (const mode of order) {
    const key = (reverse ? 'reverse-' : 'forward-') + mode;
    if (directory) report.trials.push(read(join(directory, key + '.json')));
    const trial = report.trials[index++];
    checkTrial(trial, mode, reverse);
    assert.equal(trial.adapter, report.trials[0].adapter);
    assert.equal(trial.product, report.trials[0].product);
    if (reverse) {
      const prior = report.trials[modes.indexOf(mode)];
      assert.deepEqual(trial.frames.map(f => f.png), prior.frames.map(f => f.png));
      assert.deepEqual(trial.resources, prior.resources);
    }
    if (!reverse && mode === 'full') {
      for (const [i, frame] of trial.frames.entries()) {
        const file = 'full-' + (i + 1) + '.webp';
        const path = directory ? join(directory, file) : local('../../docs/rendering-comparisons/calibrated/' + file);
        assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), frame.webp);
        assert.deepEqual(Object.keys(frame.luminance), Object.keys(baseline.frames[i].patches));
        assert(Object.values(frame.luminance).every(Number.isFinite));
      }
    }
    for (const [motion, { timing, playback, writes }] of Object.entries(trial.motion)) {
      const { host, interval, over25ms } = playback;
      rows.push({ key, motion, gpu: timing.p95Ms, host: host.p95Ms, interval: interval.p95Ms,
        late: over25ms, draws: writes.draws, investigate: timing.p95Ms > 16.67 || host.p95Ms > 5 || over25ms > 0 });
    }
  }
}
assert.equal(report.trials.length, 8);
if (directory) report.isolation = read(join(directory, 'isolation.json')).table;
const isolation = report.isolation;
assert.equal(isolation.product, report.trials[0].product);
assert.equal(isolation.inputs, baseline.inputs);
assert.deepEqual(isolation.trials.map(t => t.mode),
  ['refreshed', 'assigned', 'unassigned', 'static', 'static', 'unassigned', 'assigned', 'refreshed']);
const table = report.trials[1].motion.table;
for (const { mode, timing, playback, writes } of isolation.trials) {
  assert.equal(timing.samples, 21);
  assert.equal(playback.host.samples, 180);
  assert.equal(playback.interval.samples, 180);
  assert.deepEqual(writes, mode === 'static' ? { ...table.writes, draws: 375, indexed: 373 } : table.writes);
}
if (directory) {
  assert.deepEqual(await roomFingerprints(), baseline.projects);
  if (destination) writeFileSync(destination, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
console.table(rows);
