import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

const load = name => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const original = load('rendering-r8.0.json');
const calibrated = load('rendering-r8.5.json');
export const modes = ['control', 'direct', 'probe', 'full'];

function stats(values, samples) {
  assert.equal(values.samples, samples);
  assert(values.medianMs > 0 && values.p95Ms >= values.medianMs && Number.isFinite(values.p95Ms));
}

export function checkTrial(trial, mode, reverse) {
  const { frames, resources, motion, setup, edits } = trial;
  const control = mode === 'control';
  const full = mode === 'full';
  const probe = mode === 'probe';
  assert.equal(trial.mode, mode);
  assert.equal(trial.reverse, reverse);
  assert.equal(trial.inputs, control ? original.inputs.original : calibrated.inputs);
  assert.deepEqual(trial.before, [0, 0, 0]);
  assert.deepEqual(trial.after, trial.before);
  assert(trial.coldMs > 0 && trial.peakKiB > 0);
  assert.deepEqual(Object.keys(setup), full ? ['bakeMs'] : probe ? ['refreshMs'] : []);
  assert(Object.values(setup).every(ms => ms > 0));
  assert.equal(edits.Fixture.length, reverse ? 1 : 2);
  assert.equal(edits.Night.length, 1);
  assert([...edits.Fixture, ...edits.Night, edits.restore].every(ms => ms > 0));
  assert.equal(frames.length, 3);
  for (const [i, frame] of frames.entries()) {
    const reference = calibrated.frames[i + (probe ? 3 : 0)];
    const camera = control ? original.cameras[i].camera : reference.metadata.camera;
    assert.equal(frame.camera, camera.nodeId);
    assert.equal(frame.ev, control ? 0 : reference.metadata.actualEV);
    assert.deepEqual(frame.reflections, control ? original.common.reflections : reference.metadata.reflections);
    assert.deepEqual(frame.bake, full ? { status: 'Ready', quality: 'Full', bound: true } : original.common.bake);
    assert(frame.captureMs > 0);
    assert.match(frame.png, /^[a-f0-9]{64}$/);
    if (!full) assert.equal(frame.png, control ? original.frames[i].png : reference.png);
  }
  const batches = control ? 251 : 253;
  assert.equal(resources.batches, batches);
  assert.equal(resources.placements, 1205);
  assert.equal(resources.bufferBytes, 1354440);
  assert.equal(resources.cubes.residentBytes, 17088496 + (probe ? 4194320 : 0));
  assert.equal(resources.indirect, full ? 23232276 : 0);
  const tasks = ['still', 'table', 'camera'];
  assert.deepEqual(Object.keys(motion), reverse ? tasks.reverse() : tasks);
  for (const [kind, { timing, playback, writes }] of Object.entries(motion)) {
    for (const sample of [timing, timing.geometry, timing.lighting]) stats(sample, 21);
    stats(playback.interval, 180);
    stats(playback.host, 180);
    assert(Number.isInteger(playback.over25ms) && playback.over25ms >= 0 && playback.over25ms <= 180);
    const camera = kind === 'camera';
    const indexed = batches + (full ? 6 : 0) + (kind === 'table' ? (full ? 120 : 913) : 0);
    if (trial.uploads === 'ranges') {
      const [bufferWrites, bufferBytes] = camera ? [5, 2372] : kind === 'table' ? [51, 13316] : [1, 4];
      assert.deepEqual(writes, { draws: indexed + 2, indexed, bufferWrites, bufferBytes, textureWrites: 0 });
      continue;
    }
    // Preserve the original full-prefix expectations for the R8.6 archive.
    assert.deepEqual(writes, { draws: indexed + 2, indexed, bufferWrites: batches * 3 + 2 + (camera ? 4 : 0),
      bufferBytes: camera ? 201332 : 198964, textureWrites: 0 });
  }
}
