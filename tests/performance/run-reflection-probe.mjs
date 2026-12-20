import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads, lightingBaselineInput } from './editor-reads.mjs';
import { probeTiming as experiment } from './environment-timing.mjs';

const baseline = JSON.parse(await readFile(new URL('./rendering-r2.5.5-room.json', import.meta.url), 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const { positionals, values: { finishes } } = parseArgs({
  allowPositionals: true, options: { finishes: { type: 'boolean', default: false } },
});
const [output] = positionals;
assert(positionals.length <= 1 && (!finishes || output),
  'Usage: node tests/performance/run-reflection-probe.mjs [OUTPUT_DIR [--finishes]]');
const reads = new Map();
const server = editorReads((path, body) => reads.set(path, sha(lightingBaselineInput(path, body))))
  .listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { project, scene } = baseline;
  if (output) await mkdir(output, { recursive: true });
  const trials = [];
  if (finishes) trials.push({ finishes });
  else if (!output) trials.push(null);
  else for (const frames of [180, 360]) {
    for (const reverse of [false, true]) trials.push({ frames, reverse, samples: 21 });
  }
  const entry = finishes ? 'probe-finishes' : 'reflection-probe';
  const run = finishes ? 'reviewFinishes' : 'probeStudy';
  const reports = [];
  for (const options of trials) {
    reads.clear();
    const args = JSON.stringify([project, scene, options]);
    const result = await runBrowser('tests/performance/' + entry + '.mjs', async ({ evaluate, product }) => ({
      project, scene, product, options, ...await evaluate(`window.${run}(...${args})`),
    }), finishes ? [omitFont] : [omitFont, experiment], 'es', 'http://127.0.0.1:' + server.address().port);
    result.inputSha256 = sha(JSON.stringify([...reads].sort()));
    assert.equal(result.inputSha256, baseline.trials[0].inputSha256);
    if (!options) {
      console.log(JSON.stringify(result, null, 2));
      continue;
    }
    for (const [key, data] of Object.entries(result.images)) {
      const bytes = Buffer.from(data.split(',')[1], 'base64');
      const hash = sha(bytes);
      result.images[key] = hash;
      if (reports.length) assert.equal(hash, reports[0].images[key], key);
      else await writeFile(join(output, key + '.webp'), bytes);
    }
    if (finishes) {
      for (const variant of ['authoredWood', 'smooth', 'rough']) {
        for (const i of [1, 2, 3]) {
          assert.notEqual(result.images[variant + '-global-' + i], result.images[variant + '-local-' + i]);
        }
      }
      await copyFile(new URL('./probe-review.html', import.meta.url), join(output, 'probe-review.html'));
      await writeFile(join(output, 'finishes.json'), JSON.stringify(result, null, 2) + '\n');
      continue;
    }
    const { frames, reverse } = options;
    assert.equal(result.released, baseline.trials[0].residentBytes);
    for (const label of [1, 2, 3, 'open']) {
      assert.notEqual(result.images['local-' + label], result.images['global-' + label]);
      if (label !== 'open') assert.equal(result.images['global-' + label], baseline.trials[0].images['on-' + label]);
    }
    reports.push(result);
    await writeFile(join(output, 'report.json'), JSON.stringify(reports, null, 2) + '\n');
    console.log('Verified', frames, reverse ? 'reverse' : 'forward');
  }
} finally {
  server.close();
}
