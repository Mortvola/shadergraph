import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { sampleReview } from './sample-review.mjs';
import { writeFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { join } from 'node:path';
import { omitFont, runBrowser } from '../browser.mjs';
import { checkTrial, modes } from './final-checks.mjs';
import { editorReads } from './editor-reads.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function run(mode, reverse) {
  const reads = new Map();
  const server = editorReads((path, body) => reads.set(path, hash(body))).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const result = await runBrowser('tests/performance/final-review.mjs',
      browser => sampleReview(browser, 'window.finalReview(' + JSON.stringify(mode) + ',' + reverse + ')'),
      [omitFont],'es','http://127.0.0.1:'+server.address().port);
    return { ...result, uploads: 'ranges', inputs: hash(JSON.stringify([...reads].sort())) };
  } finally {
    server.close();
  }
}

const [directory, ...requested] = argv.slice(2);
assert(directory, 'Supply an existing directory for new trial reports');
for (const key of requested) assert(modes.some(m => key === 'forward-' + m || key === 'reverse-' + m), key);
for (const reverse of [false, true]) {
  for (const mode of reverse ? modes.toReversed() : modes) {
    const key = (reverse ? 'reverse-' : 'forward-') + mode;
    if (requested.length && !requested.includes(key)) continue;
    console.log(key);
    const trial = await run(mode, reverse);
    checkTrial(trial, mode, reverse);
    for (const [i, frame] of trial.frames.entries()) {
      if (!frame.webp) continue;
      const bytes = Buffer.from(frame.webp.split(',')[1], 'base64');
      await writeFile(join(directory, 'full-' + (i + 1) + '.webp'), bytes, { flag: 'wx' });
      frame.webp = hash(bytes);
    }
    await writeFile(join(directory, key + '.json'), JSON.stringify(trial), { flag: 'wx' });
  }
}
