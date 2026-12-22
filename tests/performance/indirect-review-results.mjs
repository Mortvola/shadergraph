import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { argv } from 'node:process';
import { join } from 'node:path';
import { URL } from 'node:url';

const read = name => readFileSync(new URL(name,import.meta.url));
const archive = JSON.parse(read('rendering-r6.0.json'));
const [baseline,forward,reverse,tags] = argv.slice(2);
const load = file => JSON.parse(readFileSync(file,'utf8'));
const report = dir => load(join(dir,'report.json'));
const { control, trials, audit } = baseline
  ? { control: load(baseline), trials: [report(forward),report(reverse)], audit: report(tags) }
  : JSON.parse(read('rendering-r6.8.json'));
assert.deepEqual(control.views,archive.views);
assert.deepEqual(control.room,archive.room);
assert.deepEqual(trials.map(t => t.bakeOffset),[0,0.15]);
const rows = [];
for (const [i,trial] of trials.entries()) {
  assert.deepEqual(Object.keys(trial.motion), i ? ['baked','direct'] : ['direct','baked']);
  assert.deepEqual(trial.hashes,trials[0].hashes);
  assert.deepEqual(trial.inspection,trials[0].inspection);
  assert.deepEqual(trial.views,trials[0].views);
  assert.deepEqual(trial.shadow,trials[0].shadow);
  assert.equal(trial.inspection.mapped,450);
  assert.equal(trial.inspection.covered,483017);
  assert(trial.bakeMs > trial.restoreMs && trial.restoreMs > 0);
  const [a,b] = trial.inspection.pair;
  assert.notEqual(a.key,b.key);
  assert.equal(a.material,b.material);
  assert.notEqual(a.mean,b.mean);
  assert.equal(trial.inspection.movable,122);
  assert(trial.shadow.entered && trial.shadow.departed && trial.bytes <= 32*1024*1024);
  for (const [v,view] of trial.views.entries()) {
    assert.equal(view.name,archive.views[v].name);
    const { coverage, direct } = audit.views[v];
    assert.deepEqual(direct,view.direct);
    assert.equal(audit.hashes['direct-'+(v+1)],trial.hashes['direct-'+(v+1)]);
    assert(coverage.frame.pbr > 0 && coverage.frame.pbr < coverage.frame.pixels);
    for (const key of ['upper','passage','bounce']) assert(view[key].changed > 0);
    for (const mode of ['direct','baked']) {
      const name = mode+'-'+(v+1);
      const image = baseline ? readFileSync(join(i ? reverse : forward,name+'.webp'))
        : read('../../docs/rendering-comparisons/bounce/'+name+'.webp');
      assert.equal(createHash('sha256').update(image).digest('hex'),trial.hashes[name]);
      for (const region of Object.keys(view.rects)) assert(view[mode][region].linear.every(Number.isFinite));
    }
  }
  for (const mode of ['direct','baked']) for (const [j,sample] of trial.motion[mode].entries()) {
    const { timing, playback, writes } = sample;
    const base = trial.motion.direct[j];
    const extra = mode === 'direct' ? 0 : 6;
    const draws = (j ? 373 : 253) + extra;
    assert.deepEqual(writes,{ ...archive.motion[0].writes, draws, indexed: draws-2 });
    assert.equal(timing.samples,21);
    assert.equal(playback.interval.samples,180);
    assert.equal(playback.host.samples,180);
    const gpu = timing.p95Ms, host = playback.host.p95Ms;
    const delta = +(gpu-base.timing.p95Ms).toFixed(3);
    rows.push({ trial: i+1, mode, moving: !!j, draws, median: timing.medianMs, gpu, delta, host,
      late: playback.over25ms, drain: playback.drainMs, investigate: gpu > 16.67 || delta > 0.5
        || host > 5 || host > 1.25*base.playback.host.p95Ms || playback.over25ms > 0 });
  }
}
console.table(rows);
