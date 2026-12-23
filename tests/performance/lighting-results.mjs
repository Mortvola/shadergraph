import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { reviewLighting } from './lighting-checks.mjs';

const [room, arena, roomCapture, arenaCapture, output] = argv.slice(2);
const local = file => new URL('rendering-r9.5' + file, import.meta.url);
const read = file => JSON.parse(readFileSync(file));
function arenaBlocks(prefix) {
  const trials = [];
  let meta;
  for (let i = 0; i < 6; i++) {
    const { trials: block, ...settings } = read(prefix + i + '.json').arena;
    meta ??= settings;
    assert.deepEqual(settings, meta);
    assert(block.every(t => t.block === i));
    trials.push(...block);
  }
  return { ...meta, trials };
}
const data = room ? { ...read(room), arena: arenaBlocks(arena),
  captures: { ...read(roomCapture), ...read(arenaCapture) } }
  : JSON.parse(gunzipSync(readFileSync(local('.samples.json.gz'))));
const report = {};
const images = {};
for (const name of ['room', 'arena']) {
  const run = data[name];
  const capture = data.captures[name];
  const { preview } = capture;
  if (name === 'arena') {
    const { base, noBloom } = capture.effectFrames;
    assert.equal(base.length, 120);
    assert.equal(base[34], preview.frames.base.hash);
    assert.equal(new Set(base).size, 120);
    assert.deepEqual(base, noBloom);
  }
  for (const key of ['product', 'adapter', 'inputs', 'coverage']) assert.deepEqual(capture[key], run[key]);
  const { groups, ...results } = reviewLighting(run, name === 'arena');
  const { hashes, summary } = results;
  assert.deepEqual(Object.keys(preview.frames).sort(), preview.modes.toSorted());
  assert.equal(preview.modes.length, Object.keys(hashes).length - 2);
  for (const [mode, frame] of Object.entries(preview.frames)) {
    assert.equal(frame.hash, hashes[mode]);
    assert.deepEqual(frame.size, run.trials.find(t => t.mode === mode).size);
  }
  assert.match(preview.image, /^data:image\/webp;base64,/);
  images[name] = Buffer.from(preview.image.split(',')[1], 'base64');
  // Albedo, position, normal/scratch, decal, screen and bloom. Depth24plus
  // has implementation-dependent storage and is reported separately.
  const targets = Object.fromEntries(['base', 'half'].filter(k => summary[k]).map(mode => {
    const [w, h] = preview.frames[mode].size;
    return [mode, { colorBytes: w * h * (5 * 8 + 16), depthPixels: w * h }];
  }));
  report[name] = { ...results, targets, shadowBytes: preview.depthBytes, lightBytes: preview.lightBytes,
    trials: groups.map(group => Object.values(group).map(({ mode, metrics, late, elapsedMs, drainMs, rebuilds }) =>
      ({ mode, late, elapsedMs, drainMs, rebuilds: rebuilds ?? null, times: Object.fromEntries(
        Object.entries(metrics).map(([k, v]) => [k, [v.medianMs, v.p95Ms]])) }))) };
  console.table(Object.entries(summary).map(([mode, result]) =>
    ({ mode, ...result.medianP95, late: result.late })));
}
for (const key of ['product', 'adapter', 'lightBytes', 'shadowBytes']) {
  assert.equal(report.room[key], report.arena[key]);
}
if (output) {
  writeFileSync(output + '.samples.json.gz', gzipSync(JSON.stringify(data)), { flag: 'wx' });
  writeFileSync(output + '.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  for (const [key, bytes] of Object.entries(images)) writeFileSync(output + '-' + key + '.webp', bytes, { flag: 'wx' });
}
if (!room) {
  assert.deepEqual(report, read(local('.json')));
  for (const [key, bytes] of Object.entries(images)) assert.deepEqual(bytes, readFileSync(local('-' + key + '.webp')));
}
