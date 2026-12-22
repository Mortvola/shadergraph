import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = file => JSON.parse(readFileSync(file,'utf8'));
const baseline = read(new URL('rendering-r6.8.json',import.meta.url));
const file = new URL('rendering-r7.7.json',import.meta.url);

function collect(dir) {
  const load = name => read(join(dir,name));
  const controls = ['before.json','after.json'].map(name => {
    const { views, room, product, motion } = load(name);
    assert.deepEqual(views,baseline.control.views);
    assert.deepEqual(room,baseline.control.room);
    assert.equal(product,baseline.control.product);
    return { hashes: views.map(v => v.hash), motion };
  });
  let settings;
  const trials = ['forward.json','reverse.json'].map(name => {
    const trial = load(name);
    const current = trial.pairs.map(({ direct }) => {
      const { camera, pose, lens, ...common } = direct.metadata;
      delete direct.metadata;
      return { camera, pose, lens, common };
    });
    settings ??= current;
    assert.deepEqual(current,settings);
    return trial;
  });
  const { common } = settings[0];
  const cameras = settings.map(({ common: other, ...camera }) => {
    assert.deepEqual(other,common);
    return camera;
  });
  common.lights = Object.fromEntries(Object.entries(common.lights).filter(([,light]) => light.enabled));
  return { controls, common, cameras, trials, inventory: load('inventory.log') };
}

const data = argv[2] ? collect(argv[2]) : read(file);
const { controls, common, cameras, trials, inventory } = data;
assert.deepEqual(cameras.map(c => c.camera.nodeId),[403978098,158554910,1506094774]);
assert.deepEqual(cameras.map(c => c.lens.fieldOfView),[52.3,52.2,54]);
assert.deepEqual([common.scene,common.width,common.height,common.exposure,common.actualEV,common.whiteBalanceK,
  common.tint,common.toneMapping,common.environment.intensity,common.reflections.bound,common.bake.bound],
[260,1400,1050,'Manual',0,3000,0,'Reinhard Shoulder',0,false,false]);
const lights = Object.values(common.lights);
assert.equal(lights.length,3);
assert(lights.some(l => l.mode === 'Physical' && l.useTemperature
  && l.temperatureK === 3000 && l.luminousFlux === 1800));
assert.deepEqual(inventory.chain.map(item => item.key),['material:65','shader:35','texture:85']);
assert.deepEqual(inventory.fields,['shaderId','Graph default.properties[0] (Surface).value']);
assert.deepEqual([inventory.protectedBy,inventory.materials,inventory.eligible],['shader:35',100,0]);
assert.deepEqual([inventory.assets,inventory.links],[203,1360]);
assert.equal(trials.length,2);
assert.equal(controls.length,2);
const rows = [];
function frame(label,sample,base) {
  const { timing, playback: { host, interval, over25ms }, writes } = sample;
  assert.deepEqual([timing.samples,host.samples,interval.samples],[21,180,180]);
  for (const { medianMs, p95Ms } of [timing,host,interval]) {
    assert(medianMs > 0 && p95Ms >= medianMs && Number.isFinite(p95Ms));
  }
  if (base) assert.deepEqual(writes,base.writes);
  const pair = x => [x.medianMs,x.p95Ms].join('/');
  const delta = (a,b) => +(a.p95Ms-b.p95Ms).toFixed(3);
  rows.push({ label, gpu: pair(timing), host: pair(host), interval: pair(interval), over25ms,
    draws: writes.draws, gpuDelta: base && delta(timing,base.timing),
    hostDelta: base && delta(host,base.playback.host) });
}
for (const [i,control] of controls.entries()) {
  assert.deepEqual(control.hashes,baseline.control.views.map(v => v.hash));
  assert.equal(control.motion.length,2);
  const label = i ? 'reopened' : 'control';
  control.motion.forEach((s,j) => frame(label+(j ? ' table' : ' still'),s,baseline.control.motion[j]));
}
for (const [i,t] of trials.entries()) {
  const base = baseline.trials[i];
  assert.equal(t.product,baseline.control.product);
  assert.match(t.inputs,/^[a-f0-9]{64}$/);
  assert.equal(t.inputs,trials[0].inputs);
  assert.deepEqual(t.hashes,base.hashes);
  assert.deepEqual(Object.keys(t.motion),Object.keys(base.motion));
  assert(t.firstMs > 0 && t.peakKiB > 0 && t.bytes === base.bytes);
  assert.deepEqual(t.pairs.map(p => p.direct.photo),[6756,6757,6763]);
  for (const [j,{ name, presets, direct, baked }] of t.pairs.entries()) {
    assert.equal(name,baseline.control.views[j].name);
    assert(presets.restore > 0 && presets.Night[0] > 0 && presets.Fixture[0] > 0);
    assert(direct.loadMs > 0 && direct.sliderMs > 0 && direct.captureMs > 0 && baked.captureMs > 0);
    assert.deepEqual(baked.bake,{ status: 'Ready', quality: 'Full', bound: true });
    assert.notEqual(direct.hash,baked.hash);
    for (const mode of ['direct','baked']) assert.equal(t.pairs[j][mode].hash,trials[0].pairs[j][mode].hash);
  }
  for (const [mode,samples] of Object.entries(t.motion)) {
    const label = (i ? 'reverse ' : 'forward ')+mode;
    assert.equal(samples.length,2);
    samples.forEach((s,j) => frame(label+(j ? ' table' : ' still'),s,base.motion[mode][j]));
    assert.deepEqual(t.cameraMotion[mode].writes,{ ...samples[0].writes, bufferWrites: 759, bufferBytes: 201332 });
    frame(label+' camera',t.cameraMotion[mode]);
  }
}
console.table(rows);
if (argv[3]) writeFileSync(argv[3],JSON.stringify(data,null,2)+'\n',{ flag: 'wx' });
