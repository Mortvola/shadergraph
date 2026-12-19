import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { parseArgs } from 'node:util';
import { URL } from 'node:url';
import { runBrowser, omitFont } from '../browser.mjs';
import { editorReads, roomBaselineInput } from './editor-reads.mjs';

const { values, positionals } = parseArgs({ options: {
  playback: { type: 'boolean' },
  lifetime: { type: 'boolean' },
  frames: { type: 'string', default: '61' }, verify: { type: 'boolean' },
}, allowPositionals: true });
const frames = Number(values.frames);
const ids = positionals.map(Number);
assert(!(values.playback && values.lifetime));
assert(ids.length === 4 && [frames, ...ids].every(n => Number.isSafeInteger(n) && n > 0),
  'Usage: node tests/performance/run-room-review.mjs [--lifetime|--playback] [--frames N] [--verify] A SCENE B SCENE');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function trial(study, reverse) {
  const reads = new Map();
  const server = editorReads((path, body) => {
    reads.set(path, sha(roomBaselineInput(path, body)));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const order = reverse ? [2, 1, 0] : [0, 1, 2];
    const pair = study ? ids.slice(2) : ids.slice(0, 2);
    const args = values.playback ? [frames, ...pair, order] : [frames, ...pair, study ? 'surfaces' : 'lab', order];
    const entry = values.playback ? 'roomPlayback' : 'renderBaseline';
    const result = await runBrowser('tests/performance/rendering.mjs', async ({ evaluate, product }) => ({
      product, ...await evaluate('window.' + entry + '(...' + JSON.stringify(args) + ')'),
    }), [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
    const inputSha256 = sha(JSON.stringify([...reads].sort()));
    const file = study ? './rendering-r1.6.2.json' : './rendering-r1.4.json';
    const reference = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8')).room;
    if (values.verify) assert.equal(inputSha256, reference.inputSha256);
    if (values.playback) return { pair, order, inputSha256, ...result };
    const images = {};
    for (const [key, url] of Object.entries(result.captures)) {
      images[key] = sha(Buffer.from(url.split(',')[1], 'base64'));
    }
    if (values.verify) {
      assert.deepEqual(images, reference.images);
      for (const key of ['cameras', 'placements', 'materials', 'batches', 'cold', 'warm', 'memory', 'controls']) {
        assert.deepEqual(result[key], reference[key], key);
      }
    }
    const { product, adapter, width, height, coldMs, views, batches, materials, memory } = result;
    for (const view of Object.values(views)) {
      assert.equal(view.draws, batches);
      assert.equal(view.batches, batches);
      assert.deepEqual(view.uploads, result.warm);
    }
    console.error(pair, order, Object.values(views).map(v => v.gpu?.medianMs));
    return { pair, order, product, adapter, width, height, coldMs, batches, materials, memory,
      images, inputSha256, views };
  } finally {
    server.close();
  }
}

if (values.lifetime) {
  const server = editorReads().listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const pairs = [ids.slice(0, 2), ids.slice(2)];
    const lifetime = await runBrowser('tests/performance/rendering.mjs', async ({ evaluate, page }) => {
      const rows = await evaluate('window.roomLifetime(' + JSON.stringify([...pairs, ...pairs]) + ')');
      await page('HeapProfiler.collectGarbage');
      return { rows, retainedRoots: await evaluate('window.retainedRoots()') };
    }, [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
    assert.equal(lifetime.retainedRoots, 0, 'Disposed scene roots survived collection');
    const { rows } = lifetime;
    assert.equal(rows.length, 4);
    for (const [index, row] of rows.entries()) {
      assert.equal(row.draws, index % 2 ? 244 : 230);
      assert.equal(row.geometry, 356);
      assert.equal(row.instances, row.draws * 3);
      assert.equal(row.after.geometry + row.after.instances + row.after.subscriptions, 0);
      if (index >= 2) assert.deepEqual(row.after, rows[1].after);
    }
    console.log(JSON.stringify(lifetime, null, 2));
  } finally {
    server.close();
  }
} else {
  const trials = [];
  for (const reverse of [false, true]) {
    for (const study of [reverse, !reverse]) trials.push(await trial(study, reverse));
  }
  console.log(JSON.stringify({ cpu: cpus()[0].model, memory: totalmem(), frames, trials }, null, 2));
}
