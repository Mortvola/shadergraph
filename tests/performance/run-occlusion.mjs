import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { argv } from 'node:process';
import { join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
const control = JSON.parse(await readFile(new URL('./rendering-r3.3.json', import.meta.url), 'utf8'));
const projects = await roomFingerprints();
assert.deepEqual(projects, control.projects);
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  for (const trial of ['clean', 'original', 'forward', 'reverse']) {
    const dir = join(output, trial);
    await mkdir(dir, { recursive: true });
    const { images, ...result } = await runBrowser('tests/performance/occlusion-room.mjs',
      async ({ evaluate, product }) => ({ product, ...await evaluate(`window.occlusionRoom("${trial}")`) }),
      [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
    const hashes = {};
    for (const [key, url] of Object.entries(images)) {
      const bytes = Buffer.from(url.split(',')[1], 'base64');
      hashes[key] = createHash('sha256').update(bytes).digest('hex');
      if (!result.timings.length) await writeFile(join(dir, key + (key.includes('motion') ? '.png' : '.webp')), bytes);
      if (trial === 'original' && key.startsWith('night-control')) {
        assert.equal(hashes[key], control.trials[0].hashes['physical-' + key.at(-1)]);
      }
    }
    await writeFile(join(dir, 'room.json'), JSON.stringify({ projects, hashes, ...result }, null, 2) + '\n');
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
