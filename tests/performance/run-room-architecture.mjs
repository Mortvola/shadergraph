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
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const images = await runBrowser('tests/performance/room-architecture.mjs', async ({ evaluate }) => {
    return evaluate('window.architecture(19, 258, 1205)');
  }, [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
  await mkdir(output, { recursive: true });
  for (const [name, url] of Object.entries(images)) {
    assert(url.startsWith('data:image/webp'));
    await writeFile(join(output, name + '.webp'), Buffer.from(url.split(',')[1], 'base64'));
  }
} finally {
  server.close();
}
