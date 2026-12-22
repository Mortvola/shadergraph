import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { regions,cutoff,round,tolerances } from './calibration-metrics.mjs';

const load = path => JSON.parse(readFileSync(path,'utf8'));
const baseline = load(new URL('rendering-r8.0.json',import.meta.url));
const [input,output] = argv.slice(2);
const targets = [['sofa','score'],['partition'],['blinds','bench','underTable']];
const disabled = { direct: [], noUpper: ['upper'], noPassage: ['passage'], fixture: ['upper','passage'],
  off: ['lamp','upper','passage'], unshadowed: [], baked: [] };
const roles = { '[[],1686427296]': 'lamp', '[[],570648688]': 'upper', '[[],1039517007]': 'passage' };
const modes = finish => finish.startsWith('gray') ? ['direct']
  : Object.keys(disabled).filter(mode => mode !== 'baked' || finish === 'neutral');

function collect(raw) {
  const data = { textures: raw.textures };
  for (const finish of ['original','neutral','grayLit','grayPbr']) {
    const { product, inputs, frames } = raw[finish];
    const run = data[finish] = { product, inputs, samples: {} };
    assert.deepEqual(frames.map(f => [f.mode,f.i]),modes(finish).flatMap(mode => targets.map((_,i) => [mode,i])));
    for (const { i, mode, metadata, patches, png } of frames) {
      const expected = globalThis.structuredClone({ ...baseline.common,...baseline.cameras[i] });
      for (const [id,light] of Object.entries(expected.lights)) {
        light.enabled = !disabled[mode].includes(roles[id]);
        if (mode === 'unshadowed') light.shadows[light.type === 'spot' ? 3 : 1] = false;
      }
      if (mode === 'baked') expected.bake = { status: 'Ready', quality: 'Full', bound: true };
      metadata.lights = Object.fromEntries(Object.entries(metadata.lights).filter(([id,l]) => l.enabled || roles[id]));
      assert.deepEqual(metadata,expected,finish+' '+mode+' '+i);
      assert.deepEqual(Object.keys(patches),targets[i]);
      const sample = run.samples[mode] ??= { png: [] };
      sample.png.push(png);
      Object.assign(sample,patches);
    }
  }
  return data;
}

const data = input ? collect(load(input)) : load(new URL('rendering-r8.2.json',import.meta.url));
assert.equal(data.textures.product,baseline.chart.product);
for (const finish of ['original','neutral','grayLit','grayPbr']) {
  const { product,inputs,samples } = data[finish];
  assert.equal(product,baseline.chart.product);
  assert.equal(inputs,finish === 'neutral' ? baseline.inputs.neutral : baseline.inputs.original);
  assert.deepEqual(Object.keys(samples),modes(finish));
  for (const [mode,sample] of Object.entries(samples)) {
    assert.equal(sample.png.length,targets.length);
    for (const [i,keys] of targets.entries()) {
      const controlMode = finish === 'original' ? 'original' : mode;
      const control = baseline.frames.find(f => f.i === i && f.mode === controlMode);
      const matched = !finish.startsWith('gray') && (mode === 'direct' || mode === 'baked');
      if (matched) assert.equal(sample.png[i],control.png);
      for (const key of keys) {
        const patch = sample[key];
        assert(patch.scene.every(Number.isFinite) && patch.p3.every(v => v >= 0 && v <= 1));
        const [r,g,b] = patch.p3;
        assert.equal(patch.Y,round(0.228975*r+0.691739*g+0.079286*b));
        assert.equal(patch.bg,patch.Y < cutoff || patch.p3[1] < cutoff ? null : round(patch.p3[2]/patch.p3[1]));
        if (matched) for (const field of ['scene','p3','Y','bg']) {
          assert.deepEqual(patch[field],control.patches[key][field],finish+' '+mode+' '+key);
        }
        if (finish.startsWith('gray')) continue;
        const { pbr,pixels,valid } = patch.coverage;
        const [w,h] = regions[i].patches[key][0].slice(2).map(v => Math.round(v*1400/420));
        assert.equal(pixels,w*h);
        assert.equal(Object.values(data.textures.coverage[key]).reduce((a,b) => a+b),pixels);
        assert.equal(pbr,data.original.samples.direct[key].coverage.pbr);
        assert(valid >= 0 && valid <= pbr && pbr <= pixels);
        if (mode !== 'baked') assert.equal(valid,0);
      }
    }
  }
}
// Preserve the distinction between unsupported, invalid and dim receivers.
const { direct,baked,off,noUpper,noPassage,fixture,unshadowed } = data.neutral.samples;
for (const key of targets.flat()) {
  const { pbr,valid } = baked[key].coverage;
  assert.equal(pbr,data.textures.coverage[key].other ?? 0);
  if (key === 'blinds' || key === 'partition') assert.equal(pbr,0);
  if (key === 'bench') assert(pbr > 0 && valid === 0);
  if (key === 'sofa') assert(valid > 0 && valid === pbr);
  if (key === 'score') assert(valid > 0 && valid < pbr);
  if (!valid) assert.deepEqual(baked[key].scene,direct[key].scene);
  assert.equal(baked[key].Y-direct[key].Y > tolerances.Y,key === 'underTable');
  assert(direct[key].Y-noUpper[key].Y > tolerances.Y);
  assert(data.grayLit.samples.direct[key].bg > 1.5 && data.grayPbr.samples.direct[key].bg > 1.5);
  assert(data.grayLit.samples.direct[key].Y > data.grayPbr.samples.direct[key].Y);
}
assert.deepEqual(unshadowed.blinds.scene,direct.blinds.scene);
assert(off.blinds.bg > 2 && off.score.bg > 2);
assert(direct.score.Y-noPassage.score.Y > 0.09 && direct.blinds.Y-noPassage.blinds.Y > 0.03);
assert.equal(baked.underTable.coverage.valid,baked.underTable.coverage.pixels);
assert(unshadowed.underTable.Y > 2*direct.underTable.Y);
assert.deepEqual(noPassage.underTable.scene,direct.underTable.scene);
for (const run of [off,noUpper,fixture]) assert.deepEqual(run.underTable.scene,[0,0,0]);
assert(baked.underTable.bg < direct.underTable.bg);
assert(data.original.samples.direct.underTable.bg === null);
if (output) writeFileSync(output,JSON.stringify(data,null,2)+'\n',{ flag: 'wx' });
