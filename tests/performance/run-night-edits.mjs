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
const physical = argv.includes('--physical');
const { projects } = JSON.parse(await readFile(join(output, physical ? 'playback.json' : 'report.json'), 'utf8'));
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { images, results } = await runBrowser('tests/performance/night-edits.mjs',
    ({ evaluate }) => evaluate(`window.nightEdits(${physical})`), [omitFont], 'es',
    'http://127.0.0.1:' + server.address().port);
  const bytes = url => Buffer.from(url.split(',')[1], 'base64');
  if (!physical) assert.deepEqual(bytes(images.original), await readFile(join(output, 'global-3.webp')));
  if (physical) {
    assert.equal(results.stationary.writes.draws, 253);
    assert.equal(results.moving.writes.draws, 3594);
    assert.equal(results.moving.pointShadows.length, 2);
    assert([...results.moving.pointShadows, results.moving.spotShadow].every(p => p.rebuildMs !== undefined));
  }
  await writeFile(join(output, 'moving-3.webp'), bytes(images.moving));
  await writeFile(join(output, 'edits.json'), JSON.stringify(results, null, 2) + '\n');
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
