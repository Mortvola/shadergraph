import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { budgets, checkRestarts, reviewArena, reviewRooms } from './fixture-checks.mjs';
import { matrix, order, revisions, rooms } from './review-plan.mjs';

const frozen = JSON.parse(readFileSync(new URL('rendering-r9.1.json',import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const positive = n => Number.isFinite(n) && n > 0;

export function reviewLifetime(data) {
  const { image,batches,retired } = data;
  assert.equal(sha(image),frozen.arena.cases.normal.image,'Lifetime reference changed');
  assert.equal(data.inputs,sha('[]'));
  assert.equal(batches.length,5);
  function released(row,count) {
    assert.equal(row.watched,count);
    assert.deepEqual(row.live,{ root:0,actor:0,playback:0,particles:0,light:0 });
    assert(positive(row.heapBytes) && positive(row.rssKiB));
  }
  const usage = batches[0].active[0];
  for (const key of ['geometry','instances']) assert(positive(usage[key]));
  assert(usage.peak.geometryBytes >= usage.geometry && usage.peak.instanceBytes >= usage.instances);
  const checkpoints = batches.map((batch,i) => {
    checkRestarts(batch.cycles);
    released(batch,24*(i+1));
    assert(positive(batch.peakKiB) && positive(batch.elapsedMs));
    assert.equal(batch.active.length,24);
    for (const item of batch.active) assert.deepEqual(item,usage,'Active allocation drift');
    return { cycles:batch.watched,heapBytes:batch.heapBytes,peakKiB:batch.peakKiB,rssKiB:batch.rssKiB,
      elapsedMs:batch.elapsedMs };
  });
  released(retired,120);
  assert.equal(retired.rendererReleased,true);
  const sum = key => batches.reduce((n,b) => n+b.cycles.at(-1)[key],0);
  return { usage,checkpoints,retired,requests:sum('requests'),accepted:sum('accepted'),rejected:sum('rejected') };
}

function summary(sample,writes) {
  assert.equal(sample.gpu,'supported');
  const { metrics,late,lateFraction,longest,drainMs,elapsedMs,rebuilds } = sample;
  const limits = {};
  for (const [tier,targets] of Object.entries(budgets)) {
    limits[tier] = Object.keys(targets).filter(key => metrics[key].p95Ms > targets[key]);
  }
  return { metrics,late,lateFraction,longest,drainMs,elapsedMs,rebuilds,writes,misses:limits };
}

export function reviewMatrix(records,version) {
  const roomData = {}, arenaData = {};
  for (const name of matrix) {
    const entry = records[name];
    assert.equal(entry.name,name);
    assert.equal(entry.revision,revisions[version]);
    const { result } = entry;
    assert.equal(result.product,records.control.result.product);
    assert.equal(result.adapter,records.control.result.adapter);
    if (rooms.includes(name)) {
      assert.deepEqual(result.before,[0,0,0]);
      roomData[name] = result;
    } else arenaData[name] = result;
  }
  const results = {};
  const captures = {};
  for (const [name,room] of Object.entries(reviewRooms(roomData))) {
    captures[name] = { inputs:room.inputs,frames:room.frames.map(f => f.png),coldMs:room.coldMs,
      setup:room.setup,resources:room.resources };
    for (const [task,sample] of Object.entries(room.trials)) {
      const key = name+'/'+task;
      results[key] = summary(sample,sample.writes);
    }
  }
  const arena = reviewArena(arenaData);
  for (const [name,run] of Object.entries(arena.cases)) {
    const saved = frozen.arena.cases[name];
    for (const key of ['image','trace','hits','peak','idle','end']) assert.deepEqual(run[key],saved[key],name+' '+key);
    captures[name] = { image:run.image,trace:run.trace,load:run.load,setupMs:run.setupMs };
    results[name] = summary(run.sample,run.writes);
  }
  for (const [key,{ writes }] of Object.entries(results)) {
    const [name,task] = key.split('/');
    const ref = task ? frozen.rooms[name].trials[task].writes : frozen.arena.cases[name].writes;
    for (const k of ['draws','indexed','textureWrites']) assert.equal(writes[k],ref[k],key+' '+k);
    if (version === 'baseline') assert.deepEqual(writes,ref,key+' baseline');
    else {
      for (const field of ['bufferBytes','bufferWrites']) {
        assert(Number.isSafeInteger(writes[field]) && writes[field] > 0 && writes[field] < ref[field],key+' '+field);
      }
      if (task) assert.equal(writes.bufferBytes,{ still:4,table:13316,camera:2372 }[task],key);
    }
  }
  return { captures,results };
}

export function review(data) {
  const sessions = {};
  const { product,adapter } = data.baseline.control.result;
  for (const version of Object.keys(revisions)) {
    const session = data[version];
    const life = session.lifetime;
    assert.equal(life.revision,revisions[version]);
    assert.equal(life.name,'lifetime');
    for (const { result } of Object.values(session)) {
      assert.equal(result.product,product);
      assert.equal(result.adapter,adapter);
    }
    sessions[version] = { ...reviewMatrix(session,version),lifetime:reviewLifetime(life.result) };
  }
  const comparison = {};
  for (const [key,a] of Object.entries(sessions.baseline.results)) {
    const b = sessions.candidate.results[key];
    const delta = metric => +(b.metrics[metric].p95Ms-a.metrics[metric].p95Ms).toFixed(3);
    const first = order(matrix.indexOf(key.split('/')[0]))[0];
    comparison[key] = { first,host:delta('host'),gpu:delta('frame'),late:b.late-a.late,
      bytesSaved:a.writes.bufferBytes-b.writes.bufferBytes };
  }
  return { product,adapter,revisions,budgets,comparison,...sessions };
}
