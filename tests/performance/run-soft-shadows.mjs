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

// The existing nearest sampler also reads raw cube depth in the test shader.
// WebGPU requires an explicit non-filtering layout for this pairing.
const depthSampler = {
  name: 'soft-shadow-depth-sampler',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/Renderer/RenderPasses/CombinePass.ts')) return;
    const marker = 'label: \'Deferred Combine Pass\',';
    const i = code.indexOf(marker);
    assert(i >= 0 && code.slice(i).includes('sampler: {}'));
    return code.slice(0, i) + code.slice(i).replace('sampler: {}', 'sampler: { type: \'non-filtering\' }');
  },
};

const directional = argv.includes('--directional');
const output = join(argv[2], directional ? 'directional' : 'local');
await mkdir(output, { recursive: true });
const control = JSON.parse(await readFile(new URL('./rendering-r3.3.json', import.meta.url), 'utf8'));
const projects = await roomFingerprints();
assert.deepEqual(projects, control.projects);
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { images, ...results } = await runBrowser('tests/performance/soft-room.mjs',
    async ({ evaluate, product }) => ({ product, ...await evaluate(`window.softRoom(${directional})`) }),
    [omitFont, depthSampler], 'es',
    'http://127.0.0.1:' + server.address().port);
  const hashes = {};
  for (const [key, url] of Object.entries(images)) {
    const bytes = Buffer.from(url.split(',')[1], 'base64');
    hashes[key] = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(output, key + (key.includes('blinds') ? '.png' : '.webp')), bytes);
    if (!directional && /^control-[123]$/.test(key)) {
      assert.equal(hashes[key], control.trials[0].hashes['physical-' + key.at(-1)]);
    }
  }
  await writeFile(join(output, 'room.json'), JSON.stringify({ projects, hashes, ...results }, null, 2) + '\n');
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
