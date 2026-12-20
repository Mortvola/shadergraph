import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
assert(output, 'Supply an output directory');
await mkdir(output, { recursive: true });
const archive = async version =>
  JSON.parse(await readFile(new URL('./rendering-r' + version + '.json', import.meta.url), 'utf8'));
const baseline = await archive('2.8.0');
const night = await archive('2.6.8.4');
const projects = await roomFingerprints();
for (const [id, control] of Object.entries(baseline.projects)) assert.deepEqual(projects[id], control);
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const reviews = {};
try {
  for (const mode of ['saved', 'pbr']) {
    const pbr = mode === 'pbr';
    reviews[mode] = await runBrowser('tests/performance/environment-visuals.mjs', async ({ evaluate, product }) => {
      const { keys, ...metrics } = await evaluate(`window.environmentVisuals(${pbr})`);
      assert.deepEqual(metrics.cameras, baseline.baseline.cameras);
      assert.equal(keys.length, pbr ? 84 : 85);
      const hashes = {};
      for (const key of keys) {
        const url = await evaluate(`window.environmentImages["${key}"]`);
        const bytes = Buffer.from(url.split(',')[1], 'base64');
        hashes[key] = createHash('sha256').update(bytes).digest('hex');
        if (!pbr && /^(global|local)-/.test(key)) assert.equal(hashes[key], night.captures[key], key);
        await writeFile(join(output, (pbr ? 'pbr-' : '') + key + '.webp'), bytes);
      }
      return { product, ...metrics, hashes };
    }, [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
    await writeFile(join(output, mode + '.json'), JSON.stringify(reviews[mode]));
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'report.json'), JSON.stringify({ projects, reviews }, null, 2) + '\n');
await copyFile('tests/performance/environment-visuals.html', join(output, 'index.html'));
