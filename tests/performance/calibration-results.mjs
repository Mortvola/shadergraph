import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { checkChart, checkFrame, reference } from './calibration-checks.mjs';
import { cutoff, highlight, regions, tolerances, compare } from './calibration-metrics.mjs';

const load = path => JSON.parse(readFileSync(path,'utf8'));
const archive = new URL('rendering-r8.0.json',import.meta.url);
const [directory,output] = argv.slice(2);
function collect() {
  const read = name => load(join(directory,name+'.json'));
  const chart = read('chart'), original = read('original'), neutral = read('neutral');
  const rerun = read('results');
  assert.deepEqual(rerun.common,reference.common);
  assert.deepEqual(rerun.cameras,reference.cameras);
  assert.equal(rerun.trials.length,2);
  for (const trial of rerun.trials) {
    assert.equal(trial.inputs,neutral.inputs);
    assert.deepEqual(trial.hashes,reference.trials[0].hashes);
    for (const [i,pair] of trial.pairs.entries()) for (const mode of ['direct','baked']) {
      assert.equal(pair[mode].hash,reference.trials[0].pairs[i][mode].hash);
    }
  }
  assert.equal(original.product,chart.product);
  assert.equal(neutral.product,chart.product);
  const frames = [...original.frames,...neutral.frames].map(frame => {
    checkFrame(frame);
    // Only enabled lights contribute. Store shared settings and poses once.
    const { metadata, ...entry } = frame;
    return { ...entry, bake: metadata.bake };
  });
  return { chart, regions, cutoff, highlight, tolerances, common: rerun.common, cameras: rerun.cameras,
    inputs: { original: original.inputs, neutral: neutral.inputs }, photos: original.photos, frames };
}

const data = directory ? collect() : load(archive);
assert.deepEqual(data.regions,regions);
assert.deepEqual(data.tolerances,tolerances);
assert.deepEqual([data.cutoff,data.highlight],[cutoff,highlight]);
assert.equal(data.chart.product,reference.trials[0].product);
assert.equal(data.inputs.neutral,reference.trials[0].inputs);
assert.notEqual(data.inputs.original,data.inputs.neutral);
checkChart(data.chart);
assert.deepEqual(data.frames.map(f => f.mode+'-'+f.i),
  ['original','direct','baked'].flatMap(mode => [0,1,2].map(i => mode+'-'+i)));

const rows = [];
for (const frame of data.frames) {
  const { i, mode, patches, bake } = frame;
  const metadata = { ...data.common, ...data.cameras[i], bake };
  checkFrame({ ...frame, metadata });
  const dir = mode === 'original' ? 'table' : 'bounce';
  const image = new URL('../../docs/rendering-comparisons/'+dir+'/'+mode+'-'+(i+1)+'.webp',import.meta.url);
  assert.equal(createHash('sha256').update(readFileSync(image)).digest('hex'),frame.webp);
  assert.deepEqual(Object.keys(patches),Object.keys(regions[i].patches));
  for (const p of Object.values(patches)) {
    assert(p.scene.every((v,c) => p.min[c] <= v && v <= p.max[c]));
  }
  if (mode === 'original' && i === 2) assert(patches.mirrorWall.min[2] < 0 && patches.mirrorWall.max[0] > 1);
}
for (const [i,{ photo, patches }] of regions.entries()) {
  const camera = Math.min(i,2);
  const [original,direct,baked] = data.frames.filter(f => f.i === camera);
  for (const name of Object.keys(patches)) {
    const values = [data.photos[photo][name],original.patches[name],direct.patches[name],baked.patches[name]];
    for (const p of values) {
      for (const v of [p.Y,...p.p3,p.black,p.white,p.bright]) assert(v >= 0 && v <= 1);
      assert.equal(p.rg === null && p.bg === null,p.Y < cutoff || p.p3[1] < cutoff);
      assert(p.spread.Y >= 0);
    }
    const [target,saved,neutral,full] = values;
    const bounce = compare(neutral,full);
    if (name === 'underTable') assert(bounce.Y.changed && bounce.Y.delta > 0);
    if (name === 'mirrorWall' || name === 'blinds') assert.deepEqual(neutral,full);
    rows.push({ photo, name, target: target.Y, original: saved.Y, direct: neutral.Y, full: full.Y,
      deltaY: bounce.Y.delta, limit: bounce.Y.limit,
      targetRG: target.rg, fullRG: full.rg, targetBG: target.bg, fullBG: full.bg });
  }
}
console.table(rows);
if (output) writeFileSync(output,JSON.stringify(data,null,2)+'\n',{ flag: 'wx' });
