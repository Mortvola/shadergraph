import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads, lightingBaselineInput } from './editor-reads.mjs';

const { positionals, values } = parseArgs({ args: argv.slice(2), allowPositionals: true, options: {
  frames: { type: 'string', default: '180' }, samples: { type: 'string', default: '21' },
  candidates: { type: 'string' }, compare: { type: 'boolean' }, background: { type: 'boolean' },
} });
const [project, scene] = positionals.slice(0, 2).map(Number);
const output = positionals[2];
const frames = Number(values.frames), samples = Number(values.samples);
const candidates = values.candidates && JSON.parse(values.candidates);
const baseline = async file => JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8')).trials[0];
const diffuse = values.compare && await baseline('./rendering-r2.3.4.json');
const combined = values.compare && await baseline('./rendering-r2.4.3-room.json');
if (candidates) {
  assert(!values.compare && !values.background, 'Candidates require a separate run');
  assert(Array.isArray(candidates) && candidates.length && candidates.every(pair =>
    Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite) && pair[0] >= 0),
  'Expected [intensity, rotation in degrees] pairs');
  candidates.unshift('off');
}
assert(output && [project, scene, frames, samples].every(n => Number.isSafeInteger(n) && n > 0),
  'Usage: node tests/performance/run-diffuse-room.mjs PROJECT SCENE OUTPUT_DIR');
await mkdir(output, { recursive: true });
const reference = JSON.parse(await readFile(new URL('./rendering-r1.6.2.json', import.meta.url), 'utf8')).room;
const report = { cpu: cpus()[0].model, memory: totalmem(), project, scene, frames, samples, trials: [] };
const sha = data => createHash('sha256').update(data).digest('hex');
for (const reverse of candidates ? [false] : [false, true]) {
  const reads = new Map();
  const server = editorReads((path, body) => {
    reads.set(path, sha(lightingBaselineInput(path, body)));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const args = [project, scene, reverse, frames, samples, candidates, values.compare, values.background];
    const trial = await runBrowser('tests/performance/rendering.mjs', async ({ evaluate, product }) => ({
      product, reverse, ...await evaluate('window.diffuseRoom(...' + JSON.stringify(args) + ')'),
    }), [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
    trial.inputSha256 = sha(JSON.stringify([...reads].sort()));
    trial.hdrSha256 = reads.get('/api/environments/' + trial.settings.assetId + '/file');
    assert.ok(trial.hdrSha256);
    if (values.compare) {
      assert.equal(trial.inputSha256, diffuse.inputSha256);
      assert.equal(trial.inputSha256, combined.inputSha256);
    }
    const images = {};
    for (const [key, url] of Object.entries(trial.captures)) {
      const bytes = Buffer.from(url.split(',')[1], 'base64');
      images[key] = sha(bytes);
      if (!reverse) await writeFile(join(output, key + '.webp'), bytes);
    }
    delete trial.captures;
    trial.images = images;
    if (reverse) {
      assert.equal(trial.inputSha256, report.trials[0].inputSha256);
      assert.deepEqual(images, report.trials[0].images);
    }
    for (let i = 1; i <= 3; i++) {
      assert.equal(images['off-' + i], reference.images['room-' + i], 'Disabled camera ' + i);
      if (values.compare) {
        assert.equal(images['diffuse-' + i], diffuse.images['on-' + i], 'Diffuse camera ' + i);
        assert.equal(images['on-' + i], combined.images['on-' + i], 'Combined camera ' + i);
      }
      if (values.background) assert.equal(images['sky-' + i], images['on-' + i], 'Occluded camera ' + i);
      if (!candidates) assert.notEqual(images['on-' + i], images['off-' + i]);
    }
    if (!candidates) for (const name of Object.keys(trial.views.on)) {
      if (values.compare) assert.deepEqual(trial.views.diffuse[name].writes, reference.warm);
      if (values.background) assert.deepEqual(trial.views.sky[name].writes, reference.warm);
      assert.deepEqual(trial.views.on[name].writes, trial.views.off[name].writes);
      assert.deepEqual(trial.views.off[name].writes, reference.warm);
    }
    report.trials.push(trial);
    console.error('Verified', project, scene, reverse ? 'reverse' : 'forward');
  } finally {
    server.close();
  }
}
await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
