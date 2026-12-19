import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { argv } from 'node:process';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
assert(output, 'Supply an output directory');
await mkdir(output, { recursive: true });
const projects = await roomFingerprints();
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const trials = [];
const captures = {};
try {
  for (const frames of [180, 360]) {
    for (const reverse of [false, true]) {
      const entry = 'tests/performance/night-review.mjs';
      const { images, ...trial } = await runBrowser(entry, async ({ evaluate, product }) => ({
        product, frames, reverse, ...await evaluate(`window.nightReview(${frames}, ${reverse})`),
      }), [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
      assert.equal(images.saved, images['global-1']);
      delete images.saved;
      for (const [key, url] of Object.entries(images)) {
        const bytes = Buffer.from(url.split(',')[1], 'base64');
        const hash = createHash('sha256').update(bytes).digest('hex');
        if (trials.length) assert.equal(hash, captures[key], key);
        else {
          captures[key] = hash;
          await writeFile(join(output, key + '.webp'), bytes);
        }
      }
      trials.push(trial);
      await writeFile(join(output, 'trial-' + trials.length + '.json'), JSON.stringify(trial));
    }
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'report.json'), JSON.stringify({ projects, captures, trials }, null, 2) + '\n');
