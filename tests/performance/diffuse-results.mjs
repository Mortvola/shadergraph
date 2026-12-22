import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { checkChart } from './calibration-checks.mjs';
import { compare,regions,tolerances } from './calibration-metrics.mjs';
import { finishes,upperColor,passageColor,ev,kelvin } from './diffuse-settings.mjs';

const load = path => JSON.parse(readFileSync(path,'utf8'));
const baseline = load(new URL('rendering-r8.0.json',import.meta.url));
const [input,output,directory] = argv.slice(2);
const settings = { finishes,upperColor,passageColor,ev,kelvin };
const steps = {
  control: ['control','fixture'],
  direct: ['fixture','surfaces','upper','both','exposure','balance'],
  bake: ['both','full','exposure','balance'],
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function checkSettings({ metadata,i,step },mode) {
  const expected = globalThis.structuredClone({ ...baseline.common,...baseline.cameras[i] });
  const upper = expected.lights['[[],570648688]'], passage = expected.lights['[[],1039517007]'];
  if (step === 'fixture') upper.enabled = passage.enabled = false;
  if (['upper','both','full','exposure','balance'].includes(step)) upper.color = upperColor;
  if (['both','full','exposure','balance'].includes(step)) passage.color = passageColor;
  if (mode === 'bake' && step !== 'both') expected.bake = { status: 'Ready', quality: 'Full', bound: true };
  if (step === 'exposure' || step === 'balance') {
    expected.compensationEV = Math.log2(Math.fround(2**ev));
    expected.actualEV = expected.compensationEV;
  }
  if (step === 'balance') expected.whiteBalanceK = kelvin;
  const included = Object.entries(metadata.lights).filter(([id,l]) => l.enabled || expected.lights[id]);
  const lights = Object.fromEntries(included);
  assert.deepEqual({ ...metadata,lights },expected,mode+' '+step+' '+i);
}

const images = new Map();
function collect(raw) {
  checkChart(raw.chart);
  const { product,ramp,samples } = raw.chart;
  const chart = {};
  for (const [model,values] of Object.entries(samples)) {
    chart[model] = {};
    for (const step of ['balanced','exposure','balance']) {
      assert.deepEqual(values[step].map(p => p.scene),values.balanced.map(p => p.scene));
      chart[model][step] = values[step].map(p => p.p3);
    }
  }
  const data = { product,settings,ramp,chart,inputs: {},runs: {} };
  for (const [mode,order] of Object.entries(steps)) {
    const run = raw[mode];
    assert.equal(run.product,product);
    data.inputs[mode] = run.inputs;
    assert.deepEqual(run.frames.map(f => [f.step,f.i]),order.flatMap(step => [0,1,2].map(i => [step,i])));
    const result = data.runs[mode] = {};
    for (const frame of run.frames) {
      checkSettings(frame,mode);
      const { step,i,png,patches } = frame;
      const entry = { png,patches };
      if (step === 'exposure') {
        const bytes = Buffer.from(run.images['exposure-'+(i+1)].split(',')[1],'base64');
        images.set(mode+'-'+(i+1)+'.webp',bytes);
        entry.webp = hash(bytes);
      }
      for (const p of Object.values(patches)) {
        if (i !== 2 || !['control','fixture','exposure'].includes(step)) {
          delete p.max;
          delete p.min;
        }
        if (!['control','exposure'].includes(step)) delete p.spread;
      }
      (result[step] ??= []).push(entry);
    }
  }
  return data;
}

const data = input ? collect(load(input)) : load(new URL('rendering-r8.3.json',import.meta.url));
assert.deepEqual(data.settings,settings);
assert.equal(data.product,baseline.chart.product);
assert.deepEqual(data.ramp,baseline.chart.ramp);
for (const [mode,order] of Object.entries(steps)) {
  const run = data.runs[mode];
  assert.equal(data.inputs[mode],baseline.inputs.original);
  assert.deepEqual(Object.keys(run),order);
  for (const step of order) {
    assert.equal(run[step].length,3);
    for (const [i,{ patches,png,webp }] of run[step].entries()) {
      if (step === 'control') assert.equal(png,baseline.frames[i].png);
      if (step === 'exposure') {
        const file = mode+'-'+(i+1)+'.webp';
        const url = new URL('../../docs/rendering-comparisons/diffuse/'+file,import.meta.url);
        const bytes = images.get(file) ?? readFileSync(url);
        assert.equal(hash(bytes),webp);
      }
      for (const key of Object.keys(regions[i].patches)) {
        const p = patches[key];
        if (step === 'control') assert.deepEqual(p.p3,baseline.frames[i].patches[key].p3);
        if (step === 'exposure' || step === 'balance') {
          assert.deepEqual(p.scene,run[mode === 'bake' ? 'full' : 'both'][i].patches[key].scene);
        }
      }
    }
  }
}
const { control,direct,bake } = data.runs;
assert.deepEqual(direct.both,bake.both);
for (const key of ['door','mirrorWall']) {
  assert(control.fixture[2].patches[key].scene[2] < 0);
  assert(direct.fixture[2].patches[key].min[2] > 0);
}
assert(direct.upper[2].patches.blinds.bg < direct.surfaces[2].patches.blinds.bg);
assert(direct.both[0].patches.score.bg < direct.upper[0].patches.score.bg);
assert(bake.exposure[2].patches.door.max[0] > 2*direct.exposure[2].patches.door.max[0]);
for (const [i,rgb] of data.chart.pbr.exposure.entries()) {
  assert.equal(new Set(rgb).size,1);
  assert(rgb[0] > data.chart.pbr.balanced[i][0] && rgb[0] < 1);
}
assert(data.chart.pbr.balance[2][0] > data.chart.pbr.balance[2][2]);

// Require improvement toward the photograph beyond both border uncertainty and
// the R8.0 floor. The photographs have independent exposure and framing.
function improved(i,key,metric) {
  const target = baseline.photos[regions[i].photo][key][metric];
  const before = control.control[i].patches[key], after = direct.exposure[i].patches[key];
  const change = compare(before,after)[metric];
  assert(target !== null && change && Math.abs(before[metric]-target)-Math.abs(after[metric]-target) > change.limit,
    key+' '+metric);
}
for (const key of ['door','mirrorWall']) improved(2,key,'rg');
for (const [i,key] of [[0,'score'],[0,'sofa'],[1,'partition'],[2,'blinds'],[2,'bench']]) improved(i,key,'bg');
for (const [i,key] of [[0,'score'],[2,'blinds'],[2,'door'],[2,'mirrorWall']]) improved(i,key,'Y');
const score = direct.exposure[0].patches.score;
assert(score.detail >= control.control[0].patches.score.detail && score.white === 0);
const entrance = direct.exposure[2].patches;
for (const key of ['door','doorway','mirrorWall','returnWall']) assert.equal(entrance[key].white,0);
const contrast = view => view.adjacent.Y-view.underTable.Y;
assert(contrast(entrance) >= contrast(control.control[2].patches)-tolerances.Y);
if (output) {
  for (const [name,bytes] of images) writeFileSync(join(directory,name),bytes,{ flag: 'wx' });
  writeFileSync(output,JSON.stringify(data,null,2)+'\n',{ flag: 'wx' });
}
