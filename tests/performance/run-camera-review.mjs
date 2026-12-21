import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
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
await mkdir(output, { recursive: true });
const previous = JSON.parse(await readFile(join(argv[3], 'playback.json'), 'utf8'));
const projects = await roomFingerprints();
assert.deepEqual(projects, previous.projects);
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
let review;
const images = {};
try {
  review = await runBrowser('tests/performance/camera-review.mjs', async ({ evaluate, product }) => {
    const { keys, ...results } = await evaluate('window.cameraReview()');
    const hashes = {};
    for (const key of keys) {
      const url = await evaluate(`window.cameraImages[${JSON.stringify(key)}]`);
      images[key] = url;
      const bytes = Buffer.from(url.split(',')[1], 'base64');
      hashes[key] = createHash('sha256').update(bytes).digest('hex');
      await writeFile(join(output, key + '.webp'), bytes);
    }
    return { projects, product, ...results, hashes };
  }, [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'review.json'), JSON.stringify(review, null, 2) + '\n');
const html = await readFile(new URL('./camera-review.html', import.meta.url), 'utf8');
const report = JSON.stringify({ images, views: review.views });
await writeFile(join(output, 'index.html'), html.replace('/*REPORT*/ {}', report));
