import assert from 'node:assert/strict';
import console from 'node:console';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { runBrowser } from '../browser.mjs';
import { hooks } from './reflection-build.mjs';
import { editorReads } from './editor-reads.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
assert(output, 'Supply an output directory');
await mkdir(output, { recursive: true });
const projects = await roomFingerprints();
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const trials = [];
const modes = ['mirror', 'global', 'local', 'none'];
try {
  for (const frames of [180, 360]) for (const reverse of [false, true]) {
    for (const mode of modes) {
      const key = [mode, frames, reverse ? 'on' : 'off'].join('-');
      const path = join(output, key + '.json');
      let trial;
      if (argv.includes('--resume')) {
        try {
          const saved = JSON.parse(await readFile(path, 'utf8'));
          assert.deepEqual(projects, saved.projects);
          trial = saved.trial;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      if (!trial) {
        console.log(new Date().toISOString(), key);
        trial = await runBrowser('tests/performance/reflection-review.mjs', async ({ evaluate, product }) => ({
          mode, frames, reverse, product, ...await evaluate(`window.reflectionTrial("${mode}", ${frames}, ${reverse})`),
        }), hooks(mode), 'es', origin);
        await writeFile(path, JSON.stringify({ projects, trial }));
      }
      trials.push(trial);
    }
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'report.json'), JSON.stringify({ projects, trials }, null, 2) + '\n');
