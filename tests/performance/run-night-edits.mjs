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
const linear = argv.includes('--linear');
const shadows = linear || argv.includes('--shadows');
const physical = shadows || argv.includes('--physical');
const report = join(output, physical ? 'playback.json' : 'report.json');
const { projects, trials } = JSON.parse(await readFile(report, 'utf8'));
const automatic = linear && trials?.[0]?.group === 'automatic';
const balance = automatic || (linear && trials?.[0]?.group === 'balance');
const tone = balance || (linear && trials?.[0]?.group === 'tone');
const ev = linear && trials?.[0]?.group === 'exposure' ? -2 : 0;
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { images, results } = await runBrowser('tests/performance/night-edits.mjs',
    ({ evaluate }) => evaluate(
      `window.nightEdits(${physical}, ${shadows}, ${linear}, ${ev}, ${tone}, ${balance}, ${automatic})`),
    [omitFont], 'es',
    'http://127.0.0.1:' + server.address().port);
  const bytes = url => Buffer.from(url.split(',')[1], 'base64');
  if (!physical) assert.deepEqual(bytes(images.original), await readFile(join(output, 'global-3.webp')));
  if (physical) {
    assert.equal(results.stationary.writes.draws, 253);
    assert(results.moving.writes.draws < 3594);
    assert.equal(results.moving.writes.bufferBytes, results.stationary.writes.bufferBytes);
    assert.equal(results.stationary.layers.length, 0);
    assert(results.moving.layers.length > 0 && results.moving.layers.length < 13);
    assert.equal(results.moving.layers.reduce((n, l) => n + l.runs, 253), results.moving.writes.draws);
    assert.equal(results.moving.pointShadows.length, 2);
    for (const [i, point] of results.moving.pointShadows.entries()) {
      assert.equal(point.rebuildMs !== undefined, results.moving.layers.some(l => l.point === i));
    }
    assert.equal(results.moving.spotShadow.rebuildMs !== undefined, results.moving.layers.some(l => l.point < 0));
  }
  await writeFile(join(output, linear ? 'linear-moving-3.webp' : 'moving-3.webp'), bytes(images.moving));
  await writeFile(join(output, linear ? 'linear-edits.json' : 'edits.json'), JSON.stringify(results, null, 2) + '\n');
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
