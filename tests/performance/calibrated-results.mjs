import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { roomFingerprints } from './room-fingerprints.mjs';
import { upperColor, passageColor, ev } from './diffuse-settings.mjs';
import { trials, selected } from './reflection-settings.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const local = path => new URL(path, import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const baseline = read(local('rendering-r8.0.json'));
const direct = read(local('rendering-r8.3.json')).runs.direct.exposure;
const reflection = read(local('rendering-r8.4.json')).runs[selected];
const file = local('rendering-r8.5.json');

function collect(path) {
  const { initial, reopen } = read(path);
  assert.deepEqual(initial, reopen);
  for (const frame of initial.frames) {
    frame.webp = hash(Buffer.from(frame.webp.split(',')[1], 'base64'));
    frame.metadata.lights = Object.fromEntries(Object.entries(frame.metadata.lights).filter(([, v]) => v.enabled));
  }
  return initial;
}

const archive = read(file);
const result = argv[2] ? collect(argv[2]) : archive;
if (argv[2]) {
  result.projects = await roomFingerprints();
  assert.deepEqual(result, archive);
}
assert.equal(result.projects[22].name, 'The Music Room — Calibrated Night');
assert.equal(result.projects[21].sha256, '8d8056792d68db2349fa4ca2c55cc0fe0a6e0c21421121cdfb45e7b1c78e4763');
assert.deepEqual(result.box, trials[selected].box);
assert.deepEqual(result.center, trials[selected].center.map(Math.fround));
assert.equal(result.frames.length, 6);
for (const [index, frame] of result.frames.entries()) {
  const { i, metadata, mode, png, webp } = frame;
  const bound = index >= 3;
  assert.equal(i, index % 3);
  assert.equal(mode, bound ? 'probe' : 'direct');
  const expected = globalThis.structuredClone({ ...baseline.common, ...baseline.cameras[i] });
  expected.scene = 261;
  expected.camera.nodeId = [1941509206, 2006870624, 333014544][i];
  expected.environment.assetId = 8;
  expected.actualEV = expected.compensationEV = Math.log2(Math.fround(2 ** ev));
  expected.reflections = { probe: { nodeId: 1674643536, instancePath: [] },
    status: bound ? 'Ready' : 'Needs capture', bound };
  expected.lights = {
    '[[],609848776]': expected.lights['[[],1686427296]'],
    '[[],1242013767]': { ...expected.lights['[[],570648688]'], color: upperColor },
    '[[],1025749701]': { ...expected.lights['[[],1039517007]'], color: passageColor },
  };
  assert.deepEqual(metadata, expected);
  const control = reflection.frames.find(f => f.i === i && !f.dx && f.mode === (bound ? 'on' : 'off'));
  assert.equal(png, control.png);
  assert.equal(webp, control.webp);
  if (!bound) {
    assert.equal(png, direct[i].png);
    assert.equal(webp, direct[i].webp);
  }
  const image = bound ? 'reflection/' + selected : 'diffuse/direct';
  assert.equal(hash(readFileSync(local('../../docs/rendering-comparisons/' + image + '-' + (i + 1) + '.webp'))), webp);
}
