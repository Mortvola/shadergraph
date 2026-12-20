import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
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
const reviews = {};
try {
  for (const mode of ['mirror', 'global', 'local', 'none', 'hdr']) {
    const path = join(output, mode + '-visual.json');
    if (argv.includes('--resume')) {
      try {
        const saved = JSON.parse(await readFile(path, 'utf8'));
        assert.deepEqual(saved.projects, projects);
        reviews[mode] = saved.review;
        continue;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    console.log('Capturing', mode);
    const review = await runBrowser('tests/performance/reflection-visuals.mjs', async ({ evaluate, product }) => {
      const { keys, ...metrics } = await evaluate(`window.reflectionVisuals("${mode}")`);
      const hashes = {};
      for (const key of keys) {
        const image = await evaluate(`window.reviewFrames[${JSON.stringify(key)}]`);
        const bytes = Buffer.from(image.split(',')[1], 'base64');
        hashes[key] = createHash('sha256').update(bytes).digest('hex');
        await writeFile(join(output, mode + '-' + key + '.webp'), bytes);
      }
      return { product, hashes, ...metrics };
    }, hooks(mode), 'es', origin);
    await writeFile(path, JSON.stringify({ projects, review }));
    reviews[mode] = review;
  }
  for (const key of Object.keys(reviews.mirror.hashes).filter(key => key.endsWith('-off'))) {
    assert.equal(reviews.mirror.hashes[key], reviews.global.hashes[key], 'Unmatched control ' + key);
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'visuals.json'), JSON.stringify({ projects, reviews }, null, 2) + '\n');
await copyFile('tests/performance/reflection-review.html', join(output, 'index.html'));
