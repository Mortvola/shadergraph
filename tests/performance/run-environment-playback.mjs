import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
assert(output, 'Supply an output directory');
await mkdir(output, { recursive: true });
const archive = JSON.parse(await readFile(new URL('./rendering-r2.8.1.json', import.meta.url), 'utf8'));
const automatic = argv.includes('--automatic');
const balance = automatic || argv.includes('--balance');
const balanced = automatic && JSON.parse(await readFile(new URL('./rendering-r4.4.json', import.meta.url), 'utf8'))
  .trials[0];
const tone = balance || argv.includes('--tone');
const mapped = balance && JSON.parse(await readFile(new URL('./rendering-r4.3.json', import.meta.url), 'utf8'))
  .trials[0];
const exposure = tone || argv.includes('--exposure');
const exposed = tone && JSON.parse(await readFile(new URL('./rendering-r4.2.json', import.meta.url), 'utf8'))
  .trials[0];
const camera = exposure || argv.includes('--camera');
const physical = camera || argv.includes('--physical');
const control = camera && JSON.parse(await readFile(new URL('./rendering-r3.7.json', import.meta.url), 'utf8'));
const neutral = exposure && JSON.parse(await readFile(new URL('./rendering-r4.1.json', import.meta.url), 'utf8'))
  .trials.find(t => t.group === 'linear');
const projects = await roomFingerprints();
for (const [id, control] of Object.entries(archive.projects)) assert.deepEqual(projects[id], control);
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const trials = [];
try {
  for (const frames of [180, 360]) for (const reverse of [false, true]) {
    const groups = automatic ? ['automatic'] : balance ? ['balance'] : tone ? ['tone']
      : exposure ? ['exposure'] : camera ? ['physical', 'linear']
      : physical ? ['physical'] : ['global', 'probe'];
    for (const group of reverse && camera ? groups.reverse() : groups) {
      const path = join(output, [group, frames, reverse].join('-') + '.json');
      console.log(new Date().toISOString(), path);
      if (argv.includes('--resume')) {
        try {
          const checkpoint = JSON.parse(await readFile(path, 'utf8'));
          assert.deepEqual(checkpoint.projects, projects);
          trials.push(checkpoint.trial);
          continue;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      const trial = await runBrowser('tests/performance/environment-playback.mjs', async ({ evaluate, product }) => {
        const { images, ...result } = await evaluate(`window.environmentPlayback("${group}", ${frames}, ${reverse})`);
        const hashes = {};
        for (const [key, url] of Object.entries(images)) {
          hashes[key] = createHash('sha256').update(Buffer.from(url.split(',')[1], 'base64')).digest('hex');
          if (camera) {
            const prior = control.trials[0];
            if (exposure) {
              if (key.startsWith('legacy-')) {
                assert.equal(hashes[key], prior.hashes[key.slice(7)], key);
                continue;
              }
              if (key.startsWith('neutral-')) {
                assert.equal(hashes[key], neutral.hashes[key.slice(8)], key);
                continue;
              }
              if (tone && key.startsWith('exposure-')) {
                assert.equal(hashes[key], exposed.hashes[key.slice(9)], key);
                continue;
              }
              if (balance && key.startsWith('tone-')) {
                assert.equal(hashes[key], mapped.hashes[key.slice(5)], key);
                continue;
              }
              if (automatic && key.startsWith('balance-')) {
                assert.equal(hashes[key], balanced.hashes[key.slice(8)], key);
                continue;
              }
              assert.notEqual(hashes[key], automatic ? balanced.hashes[key] : balance ? mapped.hashes[key]
                : neutral.hashes[key]);
              const w = prior.views[key].writes;
              const bytes = balance ? 48 : tone ? 0 : 16;
              assert.deepEqual(result.views[key].edit, bytes ? { ...w, bufferWrites: w.bufferWrites + 1,
                bufferBytes: w.bufferBytes + bytes } : w);
            }
            if (group === 'physical') assert.equal(hashes[key], prior.hashes[key], key);
            assert.deepEqual(result.views[key].writes, prior.views[key].writes);
            assert.equal(result.views[key].resident, prior.views[key].resident);
            continue;
          }
          if (key.startsWith('physical')) {
            assert.notEqual(hashes[key], archive.reviews.saved.hashes['global-' + key.at(-1)]);
            continue;
          }
          assert.equal(hashes[key], archive.reviews.saved.hashes[key.replace(/^(direct|saved)/, 'global')], key);
        }
        return { group, frames, reverse, product, ...result, hashes };
      }, [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
      await writeFile(path, JSON.stringify({ projects, trial }));
      trials.push(trial);
    }
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'playback.json'), JSON.stringify({ projects, trials }, null, 2) + '\n');
