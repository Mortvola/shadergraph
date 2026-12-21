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
const previous = JSON.parse(await readFile(new URL('./rendering-r3.3.json', import.meta.url), 'utf8'));
const projects = await roomFingerprints();
assert.deepEqual(projects, previous.projects);
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const review = { projects };
try {
  for (const trial of ['clean', 'original']) {
    review[trial] = await runBrowser('tests/performance/lighting-review.mjs', async ({ evaluate, product }) => {
      const { keys, ...results } = await evaluate(`window.reviewLighting(${trial === 'clean'})`);
      const hashes = {};
      for (const key of keys) {
        const url = await evaluate(`window.reviewImages[${JSON.stringify(key)}]`);
        const bytes = Buffer.from(url.split(',')[1], 'base64');
        hashes[key] = createHash('sha256').update(bytes).digest('hex');
        await writeFile(join(output, key + '.webp'), bytes);
      }
      return { product, ...results, hashes };
    }, [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'review.json'), JSON.stringify(review, null, 2) + '\n');
