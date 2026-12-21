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
await mkdir(output, { recursive: true });
const control = JSON.parse(await readFile(new URL('./rendering-r3.3.json', import.meta.url), 'utf8'));
const projects = await roomFingerprints();
assert.deepEqual(projects, control.projects);
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { images, ...results } = await runBrowser('tests/performance/emitter-room.mjs',
    async ({ evaluate, product }) => ({ product, ...await evaluate('window.emitterRoom()') }), [omitFont], 'es',
    'http://127.0.0.1:' + server.address().port);
  const hashes = {};
  for (const [key, url] of Object.entries(images)) {
    const bytes = Buffer.from(url.split(',')[1], 'base64');
    hashes[key] = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(output, key + '.webp'), bytes);
    if (key.startsWith('point')) assert.equal(hashes[key], control.trials[0].hashes['physical-' + key.at(-1)]);
  }
  await writeFile(join(output, 'room.json'), JSON.stringify({ projects, hashes, ...results }, null, 2) + '\n');
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
