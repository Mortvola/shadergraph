import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import { argv } from 'node:process';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

const output = argv[2];
assert(output, 'Supply an output directory');
const mode = argv[3] ?? 'baseline';
assert(['baseline', 'plain', 'leather', 'bench'].includes(mode), 'Unknown comparison');
const motion = argv[4] === '--motion';
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const images = await runBrowser('tests/performance/room-night.mjs', async ({ evaluate }) => {
    return evaluate(`window.night(${JSON.stringify(mode)}, ${motion})`);
  }, [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
  await mkdir(output, { recursive: true });
  const expected = { baseline: 42, plain: 9, leather: 6, bench: 6 };
  assert.equal(Object.keys(images).length, expected[mode] + (motion ? 36 : 0));
  for (const i of [1, 2, 3]) {
    assert.notEqual(images['local-' + i], images['global-' + i], 'No local reflection response');
    if (mode === 'baseline') {
      for (const label of ['upper', 'passage', 'ambient']) {
        assert.notEqual(images[label + '-' + i], images['fixture-' + i], 'Missing ' + label + ' response');
      }
    }
  }
  for (const [name, url] of Object.entries(images)) {
    assert(url.startsWith('data:image/webp'));
    await writeFile(join(output, name + '.webp'), Buffer.from(url.split(',')[1], 'base64'));
  }
} finally {
  server.close();
}
