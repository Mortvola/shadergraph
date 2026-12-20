import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv, execPath } from 'node:process';
import { URL } from 'node:url';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
assert(output, 'Supply an output directory');
await mkdir(output, { recursive: true });
const archive = JSON.parse(await readFile(new URL('./rendering-r2.6.8.4.json', import.meta.url), 'utf8'));
const calibration = argv.includes('--calibration');
const reference = calibration
  ? JSON.parse(await readFile(new URL('./rendering-r2.8.0.json', import.meta.url), 'utf8')) : archive;
const projects = await roomFingerprints();
for (const [id, control] of Object.entries(reference.projects)) assert.deepEqual(projects[id], control);
assert.equal(projects[20]?.name, 'The Music Room — Environment Review');
const ids = calibration ? ['20', '21'] : ['19', '20'];
if (calibration) assert.equal(projects[21]?.name, 'The Music Room — Lighting Calibration');
const audit = JSON.parse(execFileSync(execPath, ['tests/performance/room-copy.mjs', '--review', ...ids]));
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const runs = [];
let baseline;
try {
  for (const reverse of [false, true]) {
    for (const { project, scene } of reverse ? [audit.copy, audit.source] : [audit.source, audit.copy]) {
      console.log('Opening', project, scene, reverse ? 'reverse' : 'forward');
      const result = await runBrowser('tests/performance/environment-baseline.mjs', async ({ evaluate, product }) => {
        const view = await evaluate(`window.environmentBaseline(${project}, ${scene}, ${reverse})`);
        const captures = {};
        for (const i of [1, 2, 3]) {
          const global = 'global-' + i;
          for (const mode of ['global', 'direct', 'archive']) {
            const key = mode + '-' + i;
            const url = await evaluate(`window.baselineImages["${key}"]`);
            const bytes = Buffer.from(url.split(',')[1], 'base64');
            captures[key] = createHash('sha256').update(bytes).digest('hex');
            if (mode === 'archive') assert.equal(captures[key], archive.captures[global], global);
            else if (!baseline) await writeFile(join(output, key + '.png'), bytes);
          }
          assert.equal(captures['direct-' + i], captures[global], 'Zero intensity changed pixels for ' + global);
          assert.deepEqual(view.writes[global], archive.trials[0].views[global].steady);
          assert.deepEqual(view.writes['direct-' + i], view.writes[global]);
        }
        return { product, ...view, captures };
      }, [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
      assert.deepEqual(result.cameras, archive.trials[0].cameras);
      assert.equal(result.batches, archive.trials[0].batches);
      assert.equal(result.residentBytes, archive.trials[0].base);
      assert.deepEqual(result.lights.slice().sort(), ['Adjoining room above partition',
        'Adjoining room through passage', 'Entrance fixture 3000 K']);
      if (calibration) assert.deepEqual(result.captures, reference.baseline.captures, 'Changed R2.8.0 captures');
      baseline ??= result;
      assert.deepEqual(result, baseline, 'Changed baseline for project ' + project);
      runs.push({ project, scene, reverse });
    }
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'report.json'), JSON.stringify({ projects, audit, runs, baseline }, null, 2) + '\n');
