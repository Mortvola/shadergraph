import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { tableCandidate } from './table-candidate.mjs';

const output = argv[2];
assert(output, 'Supply a new review directory');
await mkdir(output);
const path = '/api/tree-nodes/260/751440015';
const source = await globalThis.fetch('http://localhost:3000' + path, { redirect: 'error' });
assert(source.ok);
const original = await source.text();
const file = join(output, 'candidate.json');
await writeFile(file, JSON.stringify(tableCandidate(JSON.parse(original))));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function run(key, timed) {
  const candidate = key !== 'original';
  const tree = candidate ? await readFile(file, 'utf8') : original;
  const server = editorReads(undefined, new Map([[path, tree]])).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const result = await runBrowser('tests/performance/table-review.mjs',
      ({ evaluate }) => evaluate('window.tableReview(' + candidate + ',' + timed + ')'),
      [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
    for (const [i, view] of result.views.entries()) {
      const bytes = Buffer.from(view.image.split(',')[1], 'base64');
      view.hash = hash(bytes);
      delete view.image;
      await writeFile(join(output, key + '-' + (i + 1) + '.webp'), bytes);
    }
    result.background = result.background.map(url => hash(Buffer.from(url.split(',')[1], 'base64')));
    return result;
  } finally {
    server.close();
  }
}

function staticData(result) {
  const copy = { ...result };
  for (const key of ['motion', 'controls', 'editing']) delete copy[key];
  return copy;
}

const before = await run('original', true);
const after = await run('sweep', true);
assert.deepEqual(before.background, after.background, 'Scene changed outside the tabletop replacement');
const reopened = await run('reopened', false);
assert.deepEqual(reopened, staticData(after));
const report = { before, after, reopened: reopened.views.map(v => v.hash) };
await writeFile(join(output, 'review.json'), JSON.stringify(report, null, 2) + '\n');
