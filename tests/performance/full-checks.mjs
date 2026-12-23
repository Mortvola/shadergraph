import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { stats } from './frame-times.mjs';
import { compare, summarizeTrial } from './sustained-checks.mjs';

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const baseline = read('rendering-r8.5.json');
const { trials } = read('rendering-r8.6.json');
const modes = ['plain','static','full','repeat'];
const valid = n => Number.isFinite(n) && n >= 0;

export function reviewPlayback(playback, audit, timed = true) {
  const order = timed ? modes : modes.slice(1);
  const groups = Array.from({ length: 6 }, () => ({}));
  assert.equal(playback.trials.length,6*order.length);
  for (const key of ['adapter','inputs','product','direct','full']) assert.equal(playback[key],audit[key]);
  for (const [index,t] of playback.trials.entries()) {
    const block = Math.floor(index/order.length);
    const slot = index%order.length;
    const mode = order[block % 2 ? order.length-1-slot : slot];
    assert.equal(t.mode,mode);
    assert.equal(t.block, block);
    assert.equal(t.hash, mode === 'full' ? audit.full : audit.direct);
    const extra = [];
    let gpu = t.gpu;
    if (timed && mode === 'full' && gpu.status === 'supported') {
      gpu = { ...gpu, samples: gpu.samples.map(row => {
        assert(row.length === 11 && valid(row[10]),'Missing receiver timestamp');
        extra.push(row[10]);
        return row.slice(0,10);
      }) };
    }
    const label = timed ? mode : 'plain';
    const run = summarizeTrial({ ...t, gpu, mode: label },600,index*721+121,label);
    run.mode = mode;
    if (extra.length) run.metrics.receivers = stats(extra);
    groups[block][mode] = run;
  }
  const direct = groups[0].static.writes;
  const supported = groups[0].static.gpu === 'supported';
  assert.equal(direct.draws,375);
  for (const group of groups) for (const mode of order) {
    const { gpu, writes } = group[mode];
    const delta = mode === 'full' ? audit.memory.draws : 0;
    assert.equal(gpu,mode === 'plain' ? undefined : groups[0].static.gpu);
    assert.deepEqual(writes,{ ...direct, draws: direct.draws+delta, indexed: direct.indexed+delta });
  }
  const summary = {};
  for (const mode of order) {
    const runs = groups.map(g => g[mode]);
    const median = fn => stats(runs.map(fn)).medianMs;
    const keys = Object.keys(runs[0].metrics);
    summary[mode] = {
      medianP95: Object.fromEntries(keys.map(k => [k,median(r => r.metrics[k].p95Ms)])),
      late: runs.reduce((n,r) => n+r.late,0),
      longest: Math.max(...runs.map(r => r.longest)),
      drain: median(r => r.drainMs),
      draws: runs[0].writes.draws,
    };
  }
  const sampling = {};
  for (const key of Object.keys(summary.static.medianP95)) sampling[key] = compare(groups,'full','static',key,'static');
  return { supported, summary, sampling, groups };
}

export function reviewAudit(audit) {
  const { ms, storage, memory, table, points, image, ...controls } = audit;
  assert.equal(audit.inputs,baseline.inputs);
  assert.equal(audit.direct,baseline.frames[2].webp);
  for (const mode of ['direct','full']) {
    const reference = trials.find(t => t.mode === mode);
    assert.deepEqual(audit[mode+'Views'],reference.frames.map(f => f.png));
  }
  for (const shadow of [audit.directShadow,audit.fullShadow]) {
    assert(shadow.casters > 0 && shadow.departed > 0 && shadow.entered > 0);
    assert.notEqual(shadow.rest.centerX,shadow.moved.centerX);
  }
  assert.equal(audit.movable,122);
  assert.equal(table.full.hits,0);
  assert.equal(table.moved.hits,0);
  assert.equal(table.field.mean,table.full.mean);
  assert(table.full.mean > table.direct.mean && table.moved.mean !== table.full.mean);
  assert.match(audit.full,/^[a-f0-9]{64}$/);
  assert.match(audit.moved,/^[a-f0-9]{64}$/);
  assert.notEqual(audit.direct,audit.full);
  assert.notEqual(audit.moved,audit.full);
  assert.equal(audit.stale,'Stale');
  assert.equal(audit.restored,audit.full);
  assert.equal(audit.cleared,audit.direct);
  assert.match(image,/^data:image\/webp;base64,/);
  const stages = ['layout','capture','pack','atlas','probes','visibility','encode','prepare','write','publish'];
  for (const key of [...stages,'total','restore','read','relayout','decode','rebind']) assert(valid(ms[key]),key);
  assert(Math.abs(stages.reduce((sum,k) => sum+ms[k],0)-ms.total) < 0.1,'Bake stage total');
  const payload = storage.levels.reduce((sum,n) => sum+n,0);
  assert.equal(payload,2*memory.atlas);
  assert.equal(memory.resident,23232276);
  assert.equal(memory.draws,6);
  assert.deepEqual(storage.levels,[16777216,4194304,1048576]);
  assert.match(storage.checksum,/^[a-f0-9]{64}$/);
  assert.deepEqual([memory.size,memory.mapped,memory.gutter,memory.covered],[1024,450,4,483017]);
  for (const key of ['metadata','coefficients','valid','visibility']) assert(storage[key] > 0);
  const bytes = payload+storage.coefficients+storage.visibility+storage.valid+storage.metadata;
  return { ...controls, ms, storage: { ...storage, bytes }, memory, table, points: reviewPoints(points,memory) };
}

// This is the reproducer for the original Full estimator. A solver change
// needs a new comparison against the dense samples at these same locations.
function reviewPoints(points,{ size,gutter }) {
  const expected = [[862,23],[937,40],[894,188],[683,275],[1041,167],[839,27],[965,38],[890,128],[680,207]];
  assert.deepEqual(points.map(p => [p.x,p.y]),expected);
  return points.map((p,i) => {
    assert(p.hit === 1 && p.count === 169 && p.edge > gutter,'Incomplete chart coverage');
    assert(p.texel.length === 2 && p.rawXY.length === 2 && p.texel.every((n,j) =>
      Number.isInteger(n) && n >= 0 && n < size && Math.abs(n-p.rawXY[j]) <= 1));
    assert(p.rays.length === 12 && p.dense.length === 3);
    assert([p.direct,p.full,p.field,p.filtered,p.nearest,p.raw,p.replay,...p.rays,...p.dense].every(valid));
    assert(Math.abs(p.rays.reduce((a,b) => a+b,0)/12-p.replay) < 1e-7,'Ray reconstruction');
    assert(Math.abs(p.replay-p.raw) < 1e-6,'Raw texel mismatch');
    const share = Math.max(...p.rays)/(12*p.replay);
    const ratio = p.raw/p.dense[2];
    assert(Math.abs(p.dense[1]-p.dense[2]) < 0.003,'Dense estimates disagree');
    if (i < 5) {
      assert(p.full-p.direct > 0.15 && p.full-p.field > 0.15);
      assert(p.filtered > 0.6 && p.nearest > 0.6,'Missing prefilter peak');
      assert.equal(p.strongest,i === 4 ? 'Frosted bowl' : 'Lower finial');
      assert(share > 0.88 && ratio > 9,'Missing single-ray outlier');
    } else {
      assert(share < 0.4 && ratio < 1.2 && p.full-p.direct < 0.03,'Control became a peak');
    }
    return { ...p, share, ratio };
  });
}
