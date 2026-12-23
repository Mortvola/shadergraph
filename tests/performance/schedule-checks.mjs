import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { stats } from './frame-times.mjs';
import { compare } from './sustained-checks.mjs';
import { plan } from './schedule-plan.mjs';

const baseline = JSON.parse(readFileSync(new URL('rendering-r8.5.json',import.meta.url)));
const duration = n => Number.isFinite(n) && n >= 0;
const round = n => +n.toFixed(3);

function summarize(t, first, frames, warmup, direct) {
  const { mode,timed,rows,gpu,writes } = t;
  const cut = mode === 'cut' || mode === 'autoCut';
  const automatic = mode.startsWith('auto');
  const moving = mode === 'move' || mode === 'orbit';
  if (!automatic && !['editor','orbit'].includes(mode)) assert.equal(t.before,direct);
  for (const hash of [t.before,t.changed,t.after]) assert.match(hash,/^[0-9a-f]{64}$/);
  assert.equal(t.before,t.after,'Camera failed to return');
  assert.equal(t.changed !== t.before,moving || cut,'Wrong pose');
  assert.equal(t.resets,cut ? frames+warmup : 0,'Wrong shot changes');
  assert.equal(t.first,first);
  assert.equal(rows.length,frames);
  assert(duration(t.drain) && duration(t.elapsed) && t.elapsed > 0);
  assert.equal(writes.draws,255);
  assert.equal(writes.indexed,253);
  assert.equal(writes.textureWrites,0);
  if (!automatic) {
    assert.equal(writes.bufferWrites,cut ? 6 : moving ? 5 : 1);
    assert.equal(writes.bufferBytes,cut ? 2436 : moving ? 2372 : 4);
  } else {
    // The exposure delta uniform is dirty only when the simulation step changes.
    const base = cut ? 6 : 1;
    assert([base,base+1].includes(writes.bufferWrites));
    assert.equal(writes.bufferBytes,(cut ? 2436 : 4)+4*(writes.bufferWrites-base));
  }
  let longest = 0, streak = 0, late = 0;
  const preceding = { host: 0, dispatch: 0, combined: 0, gpu: 0, missing: 0 };
  for (const [i,row] of rows.entries()) {
    assert.equal(row.length,timed ? 10 : 6);
    assert.equal(row[0],first+i,'Mismatched callback');
    assert(row.slice(1,9).every((n,j) => j === 1 ? Number.isFinite(n) : duration(n)));
    if (timed) {
      assert(Math.abs(row[4]+row[6]+row[7]+row[8]-row[5]) < 0.005,'Host stages disagree');
      assert(i%10 ? row[9] === null : duration(row[9]),'Missing queue completion');
    }
    if (row[1] <= 25) {
      streak = 0;
      continue;
    }
    late++;
    longest = Math.max(longest,++streak);
    // An interval ends at this callback. Only the preceding submission could have delayed it.
    if (!i) preceding.missing++;
    else {
      const prev = rows[i-1];
      const dispatch = prev[2]+prev[3];
      if (prev[5] > 16.67) preceding.host++;
      if (dispatch > 16.67) preceding.dispatch++;
      if (dispatch+prev[5] > 16.67) preceding.combined++;
      if (gpu?.samples[i-1]?.[1] > 16.67) preceding.gpu++;
    }
  }
  const metrics = {};
  const columns = ['interval','arrival','timer','input','host','simulation','encode','tail','completion'];
  columns.slice(0,timed ? 9 : 5).forEach((key,i) => {
    metrics[key] = stats(rows.map(r => r[i+1]).filter(n => n !== null));
  });
  if (timed) {
    assert.equal(gpu.status,'supported',gpu.error);
    assert.deepEqual(gpu.lost,[],'Lost timestamps');
    assert.equal(gpu.samples.length,frames);
    for (const [i,r] of gpu.samples.entries()) {
      assert.equal(r.length,12);
      assert.equal(r[0],first+i,'Mismatched GPU frame');
      assert(r.slice(1,4).every(duration) && duration(r[10]));
      assert.deepEqual(r.slice(4,10),[0,0,3,null,null,null],'Shadow rebuild during camera motion');
      assert(automatic ? duration(r[11]) : r[11] === null,'Unexpected meter');
    }
    for (const [name,column] of Object.entries({ frame:1,geometry:2,lighting:3,composite:10,meter:11 })) {
      if (column !== 11 || automatic) metrics[name] = stats(gpu.samples.map(r => r[column]));
    }
  } else assert.equal(gpu,undefined);
  return { mode,timed,metrics,late,lateFraction: late/frames,longest,preceding,writes,
    elapsed: t.elapsed,drain: t.drain,resets: t.resets };
}

export function reviewSession(session) {
  const { product,adapter,inputs,viewport,visibility,control,warmup,frames,trials } = session;
  assert.equal(inputs,baseline.inputs);
  assert.deepEqual(visibility,[],'Hidden viewport');
  assert.deepEqual([warmup,frames],[120,600]);
  assert.equal(control.baseline,baseline.frames[2].webp);
  assert.equal(control.png,baseline.frames[2].png);
  assert(control.paused > 0 && control.resumed > control.paused);
  const expected = plan(false);
  assert.equal(trials.length,expected.length);
  const runs = { plain: [{},{}], timed: [{},{}] };
  const poses = {};
  for (const [i,{ mode,timed }] of expected.entries()) {
    const t = trials[i];
    assert.deepEqual([t.mode,t.timed],[mode,timed]);
    const group = runs[timed ? 'timed' : 'plain'][+(i >= trials.length/2)];
    group[mode] = summarize(t,5+warmup+1+i*(warmup+frames+1),frames,warmup,control.baseline);
    const hashes = [t.before,t.changed];
    poses[mode] ??= hashes;
    assert.deepEqual(hashes,poses[mode],'Pose drift '+mode);
  }
  assert.equal(poses.orbit[0],poses.editor[0]);
  assert.equal(poses.autoCut[0],poses.auto[0]);
  const summary = {}, pairs = {};
  for (const [label,groups] of Object.entries(runs)) {
    summary[label] = {};
    pairs[label] = {};
    for (const mode of Object.keys(groups[0])) {
      const both = groups.map(g => g[mode]);
      const median = fn => round((fn(both[0])+fn(both[1]))/2);
      const p95 = {};
      for (const key of Object.keys(both[0].metrics)) p95[key] = median(r => r.metrics[key].p95Ms);
      const late = both[0].late+both[1].late;
      summary[label][mode] = { p95,late,fraction: late/(frames*2), longest: Math.max(...both.map(r => r.longest)),
        drain: median(r => r.drain) };
    }
    for (const [candidate,reference] of [['move','still'],['orbit','editor'],['auto','still'],
      ['cut','still'],['autoCut','cut'],['autoCut','auto']]) {
      if (!groups[0][candidate]) continue;
      const diffs = {};
      for (const key of Object.keys(groups[0].still.metrics)) {
        diffs[key] = compare(groups,candidate,reference,key,'still');
      }
      pairs[label][candidate+'-'+reference] = diffs;
    }
  }
  return { product,adapter,inputs,viewport,control,warmup,frames,poses,summary,pairs,runs };
}
