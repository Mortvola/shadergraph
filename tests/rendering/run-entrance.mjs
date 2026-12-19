import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from '../performance/editor-reads.mjs';
import { roomFingerprints } from '../performance/room-fingerprints.mjs';
import { planarBuild } from './planar-build.mjs';

const output = argv[2];
assert(output, 'Supply an output directory');
await mkdir(output, { recursive: true });
const projects = await roomFingerprints();
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const report = await runBrowser('tests/rendering/entrance.mjs', async ({ evaluate, product }) => {
    const { keys, ...results } = await evaluate('window.entrance()');
    // Keep individual DevTools messages small even for the lossless full-frame sweep.
    for (const key of keys) {
      const url = await evaluate(`window.framesForReview[${JSON.stringify(key)}]`);
      await writeFile(join(output, key + '.png'), Buffer.from(url.split(',')[1], 'base64'));
    }
    return { product, ...results };
  }, [omitFont, planarBuild], 'es', origin);
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
  await writeFile(join(output, 'report.json'), JSON.stringify({ projects, ...report }, null, 2) + '\n');
  console.log('Verified', report.hidden.length, 'hidden views and', Object.keys(report.views).length,
    'live comparisons. Review', join(output, 'comparison.png'));
} finally {
  server.close();
}
