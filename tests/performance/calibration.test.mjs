import assert from 'node:assert/strict';
import test from 'node:test';
import { checkFrame, reference } from './calibration-checks.mjs';
import { measure, sampleRegions, compare } from './calibration-metrics.mjs';

test('signed scene values survive display clipping and dark samples suppress unstable ratios',() => {
  const pixel = new Uint8ClampedArray([0,0,0,255,255,255,255,255]);
  const linear = [-2,0,0,1,1,1,4,1];
  const patch = measure(pixel,linear,2,[0,0,2,1]);
  assert.deepEqual(patch.scene,[-0.5,0.5,2]);
  assert.deepEqual([patch.black,patch.white,patch.bright,patch.Y],[0.5,0.5,0.5,0.5]);
  const dark = measure(pixel,null,2,[0,0,1,1]);
  assert.deepEqual([dark.rg,dark.bg],[null,null]);
  assert.throws(() => measure(pixel,[NaN,0,0,1],2,[0,0,1,1]),/Nonfinite/);
  assert.throws(() => measure(pixel,null,2,[1,0,2,1]),/Invalid patch/);
});

test('interior patch variation includes the two-pixel border and independent photo coordinates',() => {
  const image = new Uint8ClampedArray(1400*24*4);
  for (let y=8; y<10; y++) image.fill(255,y*1400*4,(y+1)*1400*4);
  const patches = { test: [[3,4,3,2],[3,3,3,3]] };
  const photo = sampleRegions(image,null,patches).test;
  assert.equal(photo.Y,0);
  const result = compare(photo,{ ...photo, Y: 0.02 });
  assert.equal(result.rg,null);
  assert.equal(result.Y.changed,false);
  assert(photo.spread.Y > 0);
  assert.equal(sampleRegions(image,image,patches).test.spread.Y,0);
});

test('reject mismatched framing, exposure, lights and bake even if both image hashes match',() => {
  const trial = reference.trials[0];
  const metadata = globalThis.structuredClone({ ...reference.common, ...reference.cameras[0] });
  const frame = { metadata, i: 0, mode: 'direct', png: trial.pairs[0].direct.hash, webp: trial.hashes['direct-1'] };
  checkFrame(frame);
  for (const change of [
    m => m.pose[12]++, m => m.lens.fieldOfView++, m => m.actualEV++, m => m.whiteBalanceK++,
    m => { Object.values(m.lights)[0].enabled = false; }, m => { m.bake.bound = true; },
  ]) {
    const copy = globalThis.structuredClone(frame);
    change(copy.metadata);
    assert.throws(() => checkFrame(copy),/mismatch/);
  }
});

test('room review rejects changed work, stale effects and history mutations while retaining slow trials', async () => {
  const { checkTrial } = await import('./final-checks.mjs');
  const { default: report } = await import('./rendering-r8.6.json', { with: { type: 'json' } });
  const probe = report.trials.find(t => t.mode === 'probe' && !t.reverse);
  const validate = trial => checkTrial(trial, 'probe', false);
  for (const change of [
    t => t.after[1]++,
    t => t.frames[2].reflections.bound = false,
    t => t.frames[0].png = t.frames[1].png,
    t => t.motion.camera.writes.textureWrites++,
    t => t.motion.table.writes.draws--,
    t => t.motion.still.playback.host.samples--,
  ]) {
    const trial = globalThis.structuredClone(probe);
    change(trial);
    assert.throws(() => validate(trial), assert.AssertionError);
  }
  const slow = globalThis.structuredClone(probe);
  slow.motion.camera.timing.p95Ms = 100;
  slow.motion.camera.playback.host.p95Ms = 50;
  validate(slow);
});
