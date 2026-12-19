import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import { argv } from 'node:process';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
const { projects } = JSON.parse(await readFile(join(output, 'report.json'), 'utf8'));
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { images, results } = await runBrowser('tests/performance/night-edits.mjs',
    ({ evaluate }) => evaluate('window.nightEdits()'), [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
  const bytes = url => Buffer.from(url.split(',')[1], 'base64');
  assert.deepEqual(bytes(images.original), await readFile(join(output, 'global-3.webp')));
  await writeFile(join(output, 'moving-3.webp'), bytes(images.moving));
  await writeFile(join(output, 'edits.json'), JSON.stringify(results, null, 2) + '\n');
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
