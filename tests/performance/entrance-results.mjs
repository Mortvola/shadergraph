import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { checkChart } from './calibration-checks.mjs';

const load = path => JSON.parse(readFileSync(path,'utf8'));
const baseline = load(new URL('rendering-r8.0.json',import.meta.url));
const [input,output] = argv.slice(2);
const data = load(input ?? new URL('rendering-r8.1.json',import.meta.url));
const near = (a,b,eps = 0.001) => assert(Math.abs(a-b) < eps,`${a} expected near ${b}`);
const modes = ['off','fixture','spill','night'];
const { original, neutral, chart } = data;
if (input) {
  checkChart(chart);
  // Keep only the center card. R8.0 already stores the full reference ramp.
  for (const model of Object.values(chart.samples)) {
    for (const name of Object.keys(model)) {
      if (['warm','balanced','dark','neutral','far'].includes(name)) model[name] = model[name][2];
      else delete model[name];
    }
  }
  delete chart.diffuseControl;
  delete chart.ramp;
}
assert.equal(chart.product,baseline.chart.product);
assert.equal(data.textures.product,chart.product);
assert.deepEqual(data.textures.coverage,{
  score: { 635: 2584, 636: 2713, other: 3 }, door: { 714: 4700 }, mirrorWall: { 711: 17120 },
});
const { pbr, legacy } = chart.samples;
const encode = x => 1.055*x**(1/2.4)-0.055;
const direct = name => encode(legacy[name].scene[0])-encode(legacy.dark.scene[0]);
near(direct('far')/direct('neutral'),0.25);
near(pbr.far.scene[0]/pbr.neutral.scene[0],0.25);
for (const [name,model] of Object.entries(chart.samples)) {
  for (const key of ['dark','neutral','far']) assert.deepEqual(model[key],baseline.chart.samples[name][key][2]);
  assert.deepEqual(model.warm.scene,model.balanced.scene);
  assert(model.warm.p3[0] > model.warm.p3[1]);
}
assert(legacy.balanced.rg > 2.5);
for (const c of [0,1,2]) {
  near(original.white[c],[1.767,0.846,0.273][c]);
  near(pbr.warm.scene[c]/pbr.neutral.scene[c],original.white[c],0.002);
  near(pbr.balanced.p3[c],pbr.neutral.p3[c]);
  near(original.white.reduce((sum,x,j) => sum+x*original.matrix[4*j+c],0),1);
}

for (const [finish,run] of Object.entries({ original,neutral })) {
  assert.equal(run.product,chart.product);
  assert.equal(run.inputs,baseline.inputs[finish]);
  assert.deepEqual(run.matrix,original.matrix);
  assert.deepEqual(run.white,original.white);
  assert.deepEqual(run.frames.map(f => [f.i,f.mode]),[0,2].flatMap(i => modes.map(mode => [i,mode])));
  for (const f of run.frames) {
    const { i, mode, patches } = f;
    const lights = Object.fromEntries(Object.entries(baseline.common.lights).map(([id,light]) =>
      [id,{ ...light, enabled: mode === 'night' || mode === (light.mode === 'Physical' ? 'fixture' : 'spill') }]));
    if (input) {
      const active = Object.fromEntries(Object.entries(f.metadata.lights).filter(([id,l]) => l.enabled || lights[id]));
      assert.deepEqual({ ...f.metadata, lights: active },{ ...baseline.common,...baseline.cameras[i],lights });
      delete f.metadata;
    }
    assert.deepEqual(Object.keys(patches),i === 0 ? ['score'] : ['door','mirrorWall']);
    if (mode === 'night') {
      const controlMode = finish === 'original' ? 'original' : 'direct';
      const control = baseline.frames.find(f => f.i === i && f.mode === controlMode);
      assert.equal(f.png,control.png);
      for (const [key,p] of Object.entries(patches)) {
        assert.deepEqual(p.linear,control.patches[key].scene);
        assert.deepEqual(p.p3,control.patches[key].p3);
      }
    }
  }
  for (const key of ['score','door','mirrorWall']) {
    const samples = run.frames.map(f => f.patches[key]).filter(Boolean);
    const [off,fixture,spill,night] = samples;
    for (const p of samples) {
      assert.deepEqual(p.input,off.input);
      assert(p.decoded.every(x => x >= 0));
      const [r,g,b] = p.decoded;
      near(p.linear[2],-0.019638*r-0.078636*g+1.098274*b);
      assert(p.shoulder.every((v,c) => v <= p.balanced[c]+0.001));
      assert(p.p3.every(v => v >= 0 && v <= 1));
      for (const c of [0,1,2]) near(p.linear.reduce((sum,x,j) => sum+x*run.matrix[4*j+c],0),p.balanced[c]);
    }
    for (const c of [0,1,2]) {
      near(off.lit[c],off.input[c]*0.25);
      near(night.lit[c],fixture.lit[c]+spill.lit[c]-off.lit[c]);
    }
    assert.equal(off.negative+spill.negative,0);
    if (key !== 'mirrorWall') assert.deepEqual(samples,original.frames.map(f => f.patches[key]).filter(Boolean));
    if (key !== 'score' && finish === 'original') {
      assert(fixture.linear[2] < 0 && night.linear[2] < 0 && night.balanced[2] > 0);
    }
    if (key === 'mirrorWall' && finish === 'neutral') {
      for (const channel of off.input) near(channel,128/255);
      assert(night.linear[2] > 0 && night.p3[0]/night.p3[1] > 2);
    }
  }
}
if (output) writeFileSync(output,JSON.stringify(data,null,2)+'\n',{ flag: 'wx' });
