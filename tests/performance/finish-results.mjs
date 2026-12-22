import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { compare,regions,tolerances } from './calibration-metrics.mjs';
import { upperColor,passageColor,ev } from './diffuse-settings.mjs';
import { targets,trials,selected } from './reflection-settings.mjs';

const [dir,out] = argv.slice(2);
const read = path => JSON.parse(readFileSync(path,'utf8'));
const load = file => read(new URL(file,import.meta.url));
const baseline = load('rendering-r8.0.json');
const frozen = load('rendering-r8.3.json').runs.direct.exposure;
const images = new Map();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const order = ['off','on'].flatMap(mode => targets.flatMap((_,i) =>
  (i === 1 ? [0] : [0,-0.035,0.035]).map(dx => [mode,i,dx])));

function checkFrame({ mode,i,dx,metadata }) {
  const expected = globalThis.structuredClone({ ...baseline.common,...baseline.cameras[i] });
  expected.lights['[[],570648688]'].color = upperColor;
  expected.lights['[[],1039517007]'].color = passageColor;
  expected.actualEV = expected.compensationEV = Math.log2(Math.fround(2**ev));
  expected.reflections.bound = mode === 'on';
  const { pose } = expected;
  for (let j=0; j<3; j++) {
    assert(Math.abs(metadata.pose[12+j]-pose[12+j]-dx*pose[j]) < 1e-6);
    pose[12+j] = metadata.pose[12+j];
  }
  const lights = Object.fromEntries(Object.entries(metadata.lights).filter(([,v]) => v.enabled));
  assert.deepEqual({ ...metadata,lights },expected);
}

function collect() {
  const { photos } = read(join(dir,'references.json'));
  const runs = {};
  for (const name of Object.keys(trials)) {
    const raw = read(join(dir,name+'.json'))[name];
    const { product,inputs,box,origin,probeResidentBytes,changed,timing } = raw;
    const frames = raw.frames.map(frame => {
      checkFrame(frame);
      const { i,mode,dx,png,patches } = frame;
      const result = { mode,i,dx,png };
      for (const key of targets[i]) {
        const { Y,rg,bg,white,bright,profile } = patches[key];
        result[key] = { Y,rg,bg,white,bright,...profile };
      }
      if (dx) return result;
      if (name === selected || name === 'control') {
        const image = Buffer.from(raw.images[mode+'-'+(i+1)].split(',')[1],'base64');
        result.webp = hash(image);
        if (mode === 'on') images.set(name+'-'+(i+1)+'.webp',image);
      }
      result.drift = {};
      if (name === selected && mode === 'on') result.diffuse = {};
      for (const [key,p] of Object.entries(patches)) {
        if (targets[i].includes(key)) continue;
        const base = frozen[i].patches[key];
        if (result.diffuse) {
          const { Y,rg,bg,black,white,bright,spread } = p;
          result.diffuse[key] = { Y,rg,bg,black,white,bright,spread };
        }
        const metrics = compare(base,p);
        for (const [metric,change] of Object.entries(metrics)) {
          if (change?.changed || (p[metric] === null) !== (base[metric] === null)) {
            result.drift[key+'.'+metric] = change ?? { from: base[metric],to: p[metric] };
          }
        }
      }
      return result;
    });
    runs[name] = { product,inputs,box,origin,probeResidentBytes,changed,timing,motion: raw.motion,frames };
  }
  const { sweep } = read(join(dir,'sweep.json'));
  assert.equal(sweep.inputs,baseline.inputs.original);
  const repeat = read(join(dir,'repeat.json'))[selected];
  assert.equal(repeat.inputs,runs[selected].inputs);
  for (const frame of repeat.frames) checkFrame(frame);
  return { photos,runs,sweep: sweep.rows,repeat: {
    png: repeat.frames.map(f => f.png),motion: repeat.motion,timing: repeat.timing,
  } };
}

const data = dir ? collect() : load('rendering-r8.4.json');
for (const [i,{ photo }] of regions.entries()) for (const key of targets[Math.min(i,2)]) {
  const ref = data.photos[photo][key];
  assert.equal(ref.Y,baseline.photos[photo][key].Y);
  assert.equal(ref.bright,baseline.photos[photo][key].bright);
}
const { runs } = data;
assert.deepEqual(Object.keys(runs),Object.keys(trials));
for (const [name,run] of Object.entries(runs)) {
  const trial = trials[name];
  assert.deepEqual(run.box,trial.box ?? runs.control.box);
  assert.deepEqual(run.origin,trial.center ?? runs.control.origin);
  assert.equal(run.product,baseline.chart.product);
  assert.equal(run.inputs,baseline.inputs.original);
  assert.deepEqual(run.frames.map(f => [f.mode,f.i,f.dx]),order);
  assert.equal(run.probeResidentBytes,4194320);
  assert(run.timing.refreshMs > 0);
  for (const mode of ['off','on']) {
    const stats = run.timing[mode];
    assert(stats.samples === 15 && stats.medianMs > 0 && stats.p95Ms >= stats.medianMs);
  }
  for (const f of run.frames) {
    for (const target of targets[f.i]) {
      const p = f[target];
      assert(p.width > 0 && p.peak > p.median && p.edge > 0 && p.peak <= 1);
    }
    if (f.dx || !f.webp) continue;
    if (f.mode === 'off') {
      assert.equal(f.png,frozen[f.i].png);
      assert.equal(f.webp,frozen[f.i].webp);
    } else {
      const file = name+'-'+(f.i+1)+'.webp';
      const url = new URL('../../docs/rendering-comparisons/reflection/'+file,import.meta.url);
      assert.equal(hash(images.get(file) ?? readFileSync(url)),f.webp);
    }
  }
}
const pick = runs[selected];
assert.deepEqual(data.repeat.png,pick.frames.map(f => f.png));
assert.deepEqual(data.repeat.motion,pick.motion);
assert.deepEqual(pick.changed,{
  100734: [617,1,0.95,0,0.95],100736: [619,1,0.95,0,0.95],100766: [650,1,0.95,0,0.95],
});
for (const f of pick.frames) {
  if (f.dx) continue;
  assert(f.webp);
  assert.deepEqual(f.drift,{});
  if (f.mode === 'off') continue;
  const keys = Object.keys(regions[f.i].patches).filter(key => !targets[f.i].includes(key));
  assert.deepEqual(Object.keys(f.diffuse),keys);
  for (const key of keys) {
    const original = frozen[f.i].patches[key], measured = f.diffuse[key];
    for (const [metric,change] of Object.entries(compare(original,measured))) {
      assert.equal(measured[metric] === null,original[metric] === null);
      assert(!change?.changed,key+' '+metric+' outside R8.0 tolerance');
    }
  }
}
const center = (run,i,mode) => run.frames.find(f => f.mode === mode && f.i === i && !f.dx);
const before = center(pick,2,'off').tableHighlights, after = center(pick,2,'on').tableHighlights;
const reference = data.photos[6763].tableHighlights;
for (const [metric,goal,min] of [['Y',reference.Y,tolerances.Y],['peak',reference.profile.peak,0],
  ['width',reference.profile.width,0]]) {
  assert(Math.abs(after[metric]-goal)+min < Math.abs(before[metric]-goal),metric);
}
assert(after.white === 0 && after.edge >= before.edge);
assert(Math.abs(center(pick,1,'on').drawer.Y-data.photos[6757].drawer.Y) < tolerances.Y);
assert(pick.motion.pixels === 153*77 && pick.motion.difference > 0.001);
assert(pick.motion.mean.every(v => v > 0));
assert(data.photos[6762].tableHighlights.bright > reference.bright);
assert.equal(new Set(data.sweep.map(p => [p.sizeX,p.centerY,p.sizeZ].join('/'))).size,36);
assert(data.sweep.every(p => p.rg > after.rg));
if (out) {
  for (const [name,bytes] of images) writeFileSync(join(out,name),bytes,{ flag: 'wx' });
  writeFileSync(join(out,'rendering-r8.4.json'),JSON.stringify(data,null,2)+'\n',{ flag: 'wx' });
}
