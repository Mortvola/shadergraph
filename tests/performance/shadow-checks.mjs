import assert from 'node:assert/strict';
import { stats } from './frame-times.mjs';
import { loads, seed } from './arena-model.mjs';

const changes = ['caster', 'ancestor', 'light', 'hidden', 'casting', 'geometry', 'eligibility'];
const positions = mode => [0, 1, 2, 3].map(i => mode + i);
const sequence = ['cold', 'idle', ...positions('movable'), 'mark', ...positions('static'),
  ...changes.flatMap(name => ['Prime', 'Warm', '', 'Hold', 'Restore', 'Settled'].map(s => name + s)),
  'unmark', 'restored'];

function counts(rows, light) {
  const totals = { checks: 0, fixed: 0, resets: 0, fixedInvalidations: 0, redraws: 0, reused: 0,
    builds: 0, loads: 0, draws: 0, instances: 0 };
  for (const row of rows) {
    for (const [key, state] of Object.entries(row.lights)) {
      if (light && light !== key) continue;
      const { checks, fixed, reset, dirty, fixedDirty, layers } = state;
      assert.equal(layers, key === 'spot' ? 1 : 6);
      assert(checks > 0 && fixed >= 0 && fixed <= checks);
      assert.equal(fixedDirty & ~dirty, 0);
      if (reset) assert.equal(dirty, (1 << layers) - 1);
      totals.checks += checks;
      totals.fixed += fixed;
      totals.resets += Number(reset);
      const passes = row.passes.filter(p => p.light === key);
      let drawn = 0, built = 0;
      for (const p of passes) {
        assert((p.ms === null && p.draws === 0) || (Number.isFinite(p.ms) && p.ms >= 0));
        assert(p.layer >= 0 && p.layer < layers && p.instances >= p.draws && p.draws >= 0);
        totals.draws += p.draws;
        totals.instances += p.instances;
        const bit = 1 << p.layer;
        assert(!(drawn & bit));
        if (p.mode === 'fixed') {
          assert(!((built | fixedDirty) & bit));
          built |= bit;
          totals.builds++;
        } else {
          assert(['load', 'clear'].includes(p.mode));
          if (p.mode === 'load') {
            assert(!(fixedDirty & bit));
            totals.loads++;
          } else assert(!(built & bit));
          drawn |= bit;
          totals.redraws++;
        }
      }
      assert.equal(drawn, dirty, 'Redraw mask mismatch at ' + row.name);
      assert.equal(built & ~drawn, 0);
      totals.fixedInvalidations += fixedDirty.toString(2).split('1').length - 1;
      totals.reused += layers - passes.filter(p => p.mode !== 'fixed').length;
    }
  }
  return totals;
}

// Track static texture lifetime independently of the renderer's byte counter.
function checkResidency(frames) {
  const resident = new Map();
  for (const row of frames) {
    for (const [key, state] of Object.entries(row.lights)) {
      for (let i = 0; i < state.layers; i++) {
        if (state.fixedDirty & (1 << i)) resident.delete(key + i);
      }
    }
    for (const p of row.passes) {
      const id = p.light + p.layer;
      if (p.mode === 'fixed') {
        assert(!resident.has(id));
        resident.set(id, p.light === 'spot' ? 4194304 : 1048576);
      } else assert.equal(resident.has(id), p.mode === 'load', 'Static depth mismatch at ' + row.name);
    }
    assert.equal(row.staticBytes, [...resident.values()].reduce((a, b) => a + b, 0));
  }
}

function passTimes(rows) {
  const groups = Object.groupBy(rows.flatMap(r => r.passes), p => p.light + '/' + p.mode);
  return Object.fromEntries(Object.entries(groups).map(([key, passes]) => {
    const valid = passes.filter(p => p.ms !== null);
    return [key, { missing: passes.length - valid.length, ...stats(valid.map(p => p.ms)) }];
  }));
}

function auditPair(run, reference, names, lights) {
  assert.equal(run.reference, false);
  assert.equal(reference.reference, true);
  for (const key of ['inputs', 'product', 'adapter']) assert.equal(run[key], reference[key]);
  for (const trial of [run, reference]) {
    assert.deepEqual(trial.frames.map(r => r.name), names);
    for (const row of trial.frames) {
      assert.deepEqual(Object.keys(row.lights).sort(), lights);
      assert(row.staticBytes >= 0 && row.staticBytes <= 16 * 1024 ** 2);
      assert(row.depthBytes > 0 && row.passes.every(p => lights.includes(p.light)));
      assert.match(row.png, /^[0-9a-f]{64}$/);
    }
  }
  for (const [i, row] of run.frames.entries()) {
    const ref = reference.frames[i];
    assert.equal(row.png, ref.png, 'Output mismatch at ' + row.name);
    assert.equal(ref.staticBytes, 0);
    assert.equal(ref.depthBytes, row.depthBytes);
    for (const key of lights) {
      assert(ref.lights[key].reset);
      assert.equal(ref.lights[key].checks, row.lights[key].checks);
    }
    for (const p of ref.passes) {
      assert.equal(p.mode, 'clear');
      assert.equal(p.instances, ref.lights[p.light].checks);
    }
  }
  checkResidency(run.frames);
  const peak = fn => Math.max(...run.frames.map(fn));
  return { frames: names.length, cached: counts(run.frames), reference: counts(reference.frames),
    passTimes: passTimes(run.frames), referenceTimes: passTimes(reference.frames),
    depthBytes: peak(r => r.depthBytes), staticBytes: peak(r => r.staticBytes),
    snapshotBytes: peak(r => Object.values(r.lights).reduce((n, s) => n + s.bytes, 0)) };
}

export function checkShadows({ room, roomReference, arena, arenaReference }) {
  const lights = ['point0', 'point1', 'spot'];
  const study = auditPair(room, roomReference, sequence, lights);
  const actors = auditPair(arena, arenaReference, Array.from({ length: 121 }, (_, i) => i), ['point0']);
  assert.equal(room.fixed, 1084);
  assert.equal(roomReference.fixed, room.fixed);
  assert.equal(roomReference.hash, room.hash);
  const rows = Object.fromEntries(room.frames.map(r => [r.name, r]));
  const frame = name => counts([rows[name]]);
  const unchanged = name => {
    assert.equal(frame(name).redraws, 0, name);
    assert.equal(rows[name].png, rows.cold.png, name);
  };
  unchanged('idle');
  unchanged('restored');
  assert.equal(rows.unmark.staticBytes, 0);
  assert.equal(rows.mark.png, rows.cold.png);
  assert.equal(rows.unmark.png, rows.cold.png);
  assert.equal(frame('static0').builds, 5);
  assert.equal(frame('static3').loads, 5);
  assert.equal(frame('static3').builds, 0);
  assert.equal(frame('restored').fixed, 0);
  for (const i of [0, 1, 2, 3]) {
    assert.equal(rows['movable' + i].png, rows['static' + i].png);
    assert(frame('movable' + i).redraws > 0);
    assert(frame('static' + i).redraws > 0);
  }
  assert.equal(new Set(positions('static').map(name => rows[name].png)).size, 4);
  assert.equal(rows.static3.png, rows.cold.png);
  assert(frame('static3').draws < frame('movable3').draws);
  for (const name of changes) {
    const warm = frame(name + 'Warm');
    assert(warm.loads > 0 && !warm.builds);
    assert(frame(name).redraws && frame(name + 'Restore').redraws, name);
    assert.equal(frame(name + 'Hold').redraws, 0, name);
    if (name !== 'eligibility') assert.notEqual(rows[name].png, rows.cold.png, name);
    assert.equal(rows[name + 'Hold'].png, rows[name].png);
    assert.equal(rows[name + 'Restore'].png, rows.cold.png, name);
    unchanged(name + 'Settled');
  }
  for (const name of ['light', 'lightRestore']) {
    assert.equal(frame(name).resets, 1);
    assert.equal(rows[name].lights.point0.dirty, 63);
    assert.equal(frame(name).redraws, 6);
  }
  assert(frame('eligibility').fixed < frame('eligibilityWarm').fixed);
  assert.equal(rows.eligibility.png, rows.cold.png);
  for (const key of ['load', 'seed', 'end', 'bursts', 'hits']) assert.deepEqual(arena[key], arenaReference[key]);
  assert.deepEqual(arena.load, loads.stress);
  assert.equal(arena.seed, seed);
  assert.equal(arena.hits.reduce((a, b) => a + b), loads.stress.shots);
  assert.equal(new Set(arena.frames.map(r => r.png)).size, 121);
  for (const row of arena.frames) {
    const point = row.lights.point0;
    assert.equal(point.reset, row.name === 0);
    assert(point.dirty);
    assert.equal(point.fixed, 5);
  }
  const table = {};
  for (const name of ['movable3', 'static3']) {
    table[name] = Object.fromEntries(lights.map(light => [light, counts([rows[name]], light)]));
  }
  const transitions = Object.fromEntries(['cold', 'idle', 'mark', 'static0', 'static3', 'movable3',
    ...changes.flatMap(name => [name, name + 'Restore']), 'unmark', 'restored']
    .map(name => [name, { ...frame(name), staticBytes: rows[name].staticBytes }]));
  return { study, actors, table, transitions };
}
