import assert from 'node:assert/strict';
import console from 'node:console';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

const [output, manual, automatic] = argv.slice(2);
const read = async dir => JSON.parse(await readFile(join(dir, 'playback.json'), 'utf8'));
const a = await read(manual), b = await read(automatic);
assert.deepEqual(a.projects, b.projects);
assert.equal(a.trials.length, 4);
assert.equal(b.trials.length, 4);
const keys = Object.keys(a.trials[0].views);
const trials = [...a.trials, ...b.trials];
const playback = keys.filter(key => trials.some(t => {
  const p = t.views[key].playback;
  return p.host.p95Ms > 5 || p.interval.p95Ms > 17 || p.over25ms > t.frames * 0.01;
}));
const gpu = keys.filter(key => trials.some(t => t.views[key].gpu[1] > 16.67)
  || b.trials.filter((t, i) => t.views[key].gpu[1] - a.trials[i].views[key].gpu[1] > 0.5).length >= 2);
const pending = [...new Set([...playback, ...gpu])];
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const results = { pairs: [], motion: {} };
try {
  // Limit each browser session to fit the harness timeout.
  while (pending.length) {
    const group = pending.splice(0, 3);
    console.log('Checking', group);
    const pairs = await runBrowser('tests/performance/camera-pairs.mjs',
      ({ evaluate }) => evaluate(`window.compareCameras(${JSON.stringify(group)}, ${JSON.stringify(playback)})`),
      [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
    results.pairs.push(...pairs);
  }
  for (const [mode, dir] of Object.entries({ manual, automatic })) {
    const edits = JSON.parse(await readFile(join(dir, 'linear-edits.json'), 'utf8'));
    if (![edits.stationary, edits.moving].some(({ timing, playback: p }) =>
      timing.p95Ms > 16.67 || p.host.p95Ms > 5 || p.interval.p95Ms > 17 || p.over25ms > 1)) continue;
    console.log('Repeating table motion', mode);
    results.motion[mode] = await runBrowser('tests/performance/night-edits.mjs',
      ({ evaluate }) => evaluate(
        `window.nightEdits(true,true,true,0,true,true,${mode === 'automatic'}).then(data => data.results)`),
      [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
  }
} finally {
  server.close();
}
await writeFile(join(output, 'investigation.json'), JSON.stringify(results, null, 2) + '\n');
