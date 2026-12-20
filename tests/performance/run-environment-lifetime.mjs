import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { probeTiming, timeDecode } from './environment-timing.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
assert(output, 'Supply an output directory');
await mkdir(output, { recursive: true });
const archive = JSON.parse(await readFile(new URL('./rendering-r2.8.0.json', import.meta.url), 'utf8'));
const projects = await roomFingerprints();
for (const [id, control] of Object.entries(archive.projects)) assert.deepEqual(projects[id], control);
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const report = { projects };
try {
  report.room = await runBrowser('tests/performance/environment-lifetime.mjs', async ({ evaluate, product }) => {
    const { images, ...result } = await evaluate('window.environmentLifetime()');
    const hashes = {};
    for (const [key, url] of Object.entries(images)) {
      hashes[key] = createHash('sha256').update(Buffer.from(url.split(',')[1], 'base64')).digest('hex');
      assert.equal(hashes[key], archive.baseline.captures[key], key);
      assert.deepEqual(result.writes[key], archive.baseline.writes[key]);
    }
    assert.equal(result.batches, archive.baseline.batches);
    return { product, ...result, hashes };
  }, [omitFont, probeTiming], 'es', origin);
  // Two independent assets with the same source bytes and resolution.
  const fixtures = [archive.audit.copy, archive.audit.source]
    .map(({ project, environment }) => ({ id: project, asset: environment.assetId }));
  report.preview = await runBrowser('tests/performance/environments.jsx', async ({ evaluate, product }) => ({
    product, fixtures, ...await evaluate(`window.measureEnvironments(${JSON.stringify(fixtures)})`),
  }), [omitFont, timeDecode], 'es', origin);
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'lifetime.json'), JSON.stringify(report, null, 2) + '\n');
