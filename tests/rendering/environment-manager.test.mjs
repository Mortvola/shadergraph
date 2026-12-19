import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import Gpu from '../../src/Renderer/Gpu.ts';
import EnvironmentManager from '../../src/Environment/EnvironmentManager.ts';
import ProbeResources from '../../src/Environment/ProbeResources.ts';
import {
  cubeBudget, environmentLimits, EnvironmentMemory, radianceBytes,
} from '../../src/Environment/EnvironmentMemory.ts';

const request = { id: 1, revision: 1, resolution: 512, filterVersion: 1 };
const noop = () => {};
function device(completion = Promise.resolve()) {
  const loss = Promise.withResolvers();
  return { lost: loss.promise, lose: loss.resolve, queue: { onSubmittedWorkDone: () => completion } };
}

function setup(t, prepare, initial = device()) {
  const gpu = new Gpu();
  gpu.d = initial;
  const manager = new EnvironmentManager(gpu, prepare);
  t.after(() => manager.dispose());
  return { gpu, manager };
}

function buffer(build, bytes = 64, lifetime = 'resident') {
  return build.allocate(bytes, lifetime, () => ({ destroyed: 0, destroy() { this.destroyed++; } }));
}

test('shared consumers release independently and retire after queue completion', async t => {
  const fence = Promise.withResolvers();
  let builds = 0;
  let temporary;
  const { manager } = setup(t, async (_, build) => {
    builds++;
    temporary = buffer(build, 16, 'temporary');
    return buffer(build);
  }, device(fence.promise));
  let changes = 0;
  const changed = () => changes++;
  const one = manager.acquire(request, changed);
  const two = manager.acquire({ ...request }, changed);
  assert.equal(one.state.status, 'loading');
  await tick();
  assert.equal(builds, 1);
  assert.equal(changes, 2);
  const resource = one.state.resource;
  assert.equal(resource, two.state.resource);
  const three = manager.acquire(request, changed);
  assert.equal(three.state.resource, resource);
  one.release();
  one.release();
  two.release();
  assert.equal(one.state.status, 'released');
  assert.equal(manager.usage.residentBytes, 64);
  three.release();
  assert.deepEqual(manager.usage, { residentBytes: 0, allocatedBytes: 80, peakBytes: 80 });
  assert.equal(resource.destroyed + temporary.destroyed, 0);
  fence.resolve();
  await tick();
  assert.equal(manager.usage.allocatedBytes, 0);
  assert.equal(resource.destroyed, 1);
  assert.equal(temporary.destroyed, 1);
});

test('request dimensions and versions separate entries, queued work is serialized and cancellable', async t => {
  const gate = Promise.withResolvers();
  const jobs = [];
  const { manager } = setup(t, async (key, build) => {
    jobs.push(key);
    await gate.promise;
    return buffer(build);
  });
  const mutable = { ...request };
  manager.acquire(mutable, noop);
  mutable.id++;
  const variants = Object.keys(request).map(key => ({ ...request, [key]: request[key] * 2 }));
  for (const variant of variants) manager.acquire(variant, noop);
  manager.acquire({ ...request, id: 3 }, noop).release();
  await tick();
  assert.deepEqual(jobs, [request]);
  gate.resolve();
  await tick();
  assert.deepEqual(jobs, [request, ...variants]);
  assert.throws(() => manager.acquire({ ...request, resolution: 0 }, noop), /Invalid/);
});

for (const late of ['resolve', 'reject']) {
  test('last release aborts an active job and ignores late ' + late + ' after reacquisition', async t => {
    const gate = Promise.withResolvers();
    const jobs = [];
    const { manager } = setup(t, async (_, build) => {
      const allocation = buffer(build);
      jobs.push({ build, allocation });
      if (jobs.length === 1) await gate.promise;
      return allocation;
    });
    const a = manager.acquire(request, noop);
    const b = manager.acquire(request, noop);
    await tick();
    a.release();
    assert(!jobs[0].build.signal.aborted);
    b.release();
    assert(jobs[0].build.signal.aborted);
    assert.throws(() => buffer(jobs[0].build), { name: 'AbortError' });
    const current = manager.acquire(request, noop);
    await tick();
    assert.equal(current.state.resource, jobs[1].allocation);
    gate[late](new Error('stale'));
    await tick();
    assert.equal(current.state.resource, jobs[1].allocation);
    assert.equal(jobs[0].allocation.destroyed, 1);
    assert.equal(manager.usage.allocatedBytes, 64);
  });
}

test('partial failure releases all allocations and retry is shared', async t => {
  const jobs = [];
  const { manager } = setup(t, async (_, build) => {
    jobs.push([buffer(build), buffer(build, 32, 'temporary')]);
    if (jobs.length === 1) throw new Error('incomplete');
    return jobs[1][0];
  });
  const a = manager.acquire(request, noop);
  const b = manager.acquire(request, noop);
  await tick();
  assert.match(a.state.error.message, /incomplete/);
  assert.equal(b.state, a.state);
  assert(jobs[0].every(item => item.destroyed === 1));
  assert.equal(manager.usage.allocatedBytes, 0);
  a.retry();
  b.retry();
  await tick();
  assert.equal(jobs.length, 2);
  assert.equal(a.state.resource, jobs[1][0]);
  assert.equal(b.state.resource, a.state.resource);
});

test('device loss invalidates ready resources and only active owners rebuild on replacement', async t => {
  const builds = [];
  const { gpu, manager } = setup(t, async (_, build) => {
    builds.push(build.device);
    return buffer(build);
  }, null);
  const a = manager.acquire(request, noop);
  assert.equal(a.state.status, 'waiting');
  const first = gpu.d = device();
  await tick();
  const old = a.state.resource;
  const b = manager.acquire({ ...request, id: 2 }, noop);
  await tick();
  first.lose();
  await tick();
  assert.equal(a.state.status, 'waiting');
  assert.equal(old.destroyed, 1);
  b.release();
  const next = gpu.d = device();
  await tick();
  assert.equal(a.state.status, 'ready');
  assert.deepEqual(builds, [first, first, next]);
  manager.dispose();
  manager.dispose();
  assert.equal(a.state.status, 'released');
  gpu.d = device();
  await tick();
  assert.equal(builds.length, 3);
  assert.throws(() => manager.acquire(request, noop), /disposed/);
});

test('replacement during preparation ignores old completion and a delayed loss event', async t => {
  const gate = Promise.withResolvers();
  const { gpu, manager } = setup(t, async (_, build) => {
    if (build.device === first) await gate.promise;
    return build.device;
  });
  const first = gpu.d;
  const a = manager.acquire(request, noop);
  await tick();
  const next = gpu.d = device();
  await tick();
  assert.equal(a.state.resource, next);
  first.lose();
  gate.resolve();
  await tick();
  assert.equal(a.state.resource, next);
});

test('device budget includes scratch and retiring resources and never evicts a live allocation', async t => {
  const { peakBytes } = environmentLimits;
  const fence = Promise.withResolvers();
  let created = 0;
  const { manager } = setup(t, async ({ id }, build) => {
    if (id === 1) {
      buffer(build, peakBytes - cubeBudget, 'temporary');
      return buffer(build, cubeBudget);
    }
    return build.allocate(1, 'resident', () => { created++; return { destroy: noop }; });
  }, device(fence.promise));
  const full = manager.acquire(request, noop);
  await tick();
  const other = manager.acquire({ ...request, id: 2 }, noop);
  await tick();
  assert.match(other.state.error.message, /resident/);
  assert.equal(full.state.resource.destroyed, 0);
  full.release();
  other.retry();
  await tick();
  assert.match(other.state.error.message, /peak/);
  assert.equal(manager.usage.allocatedBytes, peakBytes);
  assert.equal(created, 0);
  fence.reject(new Error('queue lost'));
  await tick();
  other.retry();
  await tick();
  assert.equal(created, 1);
  assert.deepEqual(manager.usage, { residentBytes: 1, allocatedBytes: 1, peakBytes });
});

test('queued pairs reserve space, share fallback resolution and release reservations on cancellation', async t => {
  const gpu = new Gpu();
  const gate = Promise.withResolvers();
  const bytes = size => radianceBytes(size) + 32 ** 2 * 48;
  const builds = [];
  const manager = new EnvironmentManager(gpu, async ({ id, resolution }, build) => {
    builds.push([id, resolution]);
    if (id === 1) await gate.promise;
    return buffer(build, bytes(resolution));
  }, bytes);
  t.after(() => manager.dispose());
  const take = id => manager.acquire({ ...request, id }, noop, 256);
  const a = take(1);
  const b = take(2);
  gpu.d = device();
  await tick();
  assert.deepEqual(builds, [[1, 512]]);
  assert.equal(manager.usage.allocatedBytes, 0);
  const exact = manager.acquire({ ...request, id: 2 }, noop);
  assert.match(exact.state.error.message, /resident budget/);
  const duplicate = take(2);
  a.release();
  gate.resolve();
  await tick();
  assert.deepEqual(builds, [[1, 512], [2, 256]]);
  assert.equal(b.state.resource, duplicate.state.resource);
  const late = take(2);
  assert.equal(late.state.resource, b.state.resource);
  exact.retry();
  await tick();
  assert.equal(exact.state.status, 'ready');
  assert.equal(manager.usage.residentBytes, bytes(512) + bytes(256));
  for (const lease of [exact, duplicate, b, late]) lease.release();
  const fresh = take(2);
  await tick();
  assert.equal(manager.usage.residentBytes, bytes(512));
  fresh.release();
  await tick();
  assert.equal(manager.usage.allocatedBytes, 0);
});

test('reservations protect queued builds from other managers and survive neither failure nor device loss', async t => {
  const gpu = new Gpu();
  gpu.d = device();
  const bytes = cubeBudget;
  const gate = Promise.withResolvers();
  const owner = new EnvironmentManager(gpu, async (_request, build) => {
    buffer(build, 1);
    await gate.promise;
    throw new Error('Filter failed');
  }, () => bytes);
  const peer = new EnvironmentManager(gpu, async (_, build) => buffer(build, bytes), () => bytes);
  t.after(() => { owner.dispose(); peer.dispose(); });
  const first = owner.acquire(request, noop);
  const other = peer.acquire(request, noop);
  assert.match(other.state.error.message, /resident/);
  await tick();
  assert.equal(peer.usage.residentBytes, 1);
  gate.resolve();
  await tick();
  assert.match(first.state.error.message, /Filter failed/);
  other.retry();
  await tick();
  assert.equal(other.state.status, 'ready');
  first.release();
  const original = gpu.d;
  gpu.d = device();
  await tick();
  assert.equal(other.state.status, 'ready');
  other.release();
  gpu.d = original;
  const again = peer.acquire(request, noop);
  await tick();
  assert.equal(again.state.status, 'ready');
});

test('rapid replacements wait for retiring uploads only under peak pressure', async t => {
  const gpu = new Gpu();
  const fence = Promise.withResolvers();
  gpu.d = device(fence.promise);
  const resident = radianceBytes(512) + 49152;
  const scratch = 2048 * 1024 * 8 + 32 ** 2 * 6 * 32;
  const created = [];
  const manager = new EnvironmentManager(gpu, async ({ id }, build) => {
    await build.waitForCapacity(scratch);
    created.push(id);
    buffer(build, scratch, 'temporary');
    return buffer(build, resident);
  }, () => resident);
  t.after(() => manager.dispose());
  const take = id => manager.acquire({ ...request, id }, noop);
  const first = take(1);
  await tick();
  assert.equal(first.state.status, 'ready');
  first.release();
  const abandoned = take(2);
  await tick();
  assert.equal(abandoned.state.status, 'loading');
  abandoned.release();
  const replacement = take(3);
  await tick();
  assert.deepEqual(created, [1]);
  fence.resolve();
  await tick();
  assert.deepEqual(created, [1, 3]);
  assert.equal(replacement.state.status, 'ready');
  assert.equal(manager.usage.peakBytes, resident + scratch);
  replacement.release();
  await tick();
  assert.equal(manager.usage.allocatedBytes, 0);
});

test('BRDF allowance is charged once, including pending retirement at the device peak', async () => {
  const ledger = new EnvironmentMemory();
  const fence = Promise.withResolvers();
  const gpuDevice = device(fence.promise);
  const scope = ledger.begin(gpuDevice, new globalThis.AbortController().signal, cubeBudget);
  buffer(scope.build, cubeBudget);
  buffer(scope.build, environmentLimits.peakBytes - environmentLimits.steadyBytes, 'temporary');
  scope.finish();
  let destroyed = 0;
  const allocate = () => ledger.allocateBrdf(gpuDevice, () => ({ destroy() { destroyed++; } }));
  const table = allocate();
  assert.equal(ledger.usage.residentBytes, environmentLimits.steadyBytes);
  assert.equal(ledger.usage.allocatedBytes, environmentLimits.peakBytes);
  assert.throws(allocate, /already allocated/);
  table.release();
  table.release();
  assert.equal(ledger.usage.residentBytes, cubeBudget);
  assert.throws(allocate, /peak budget/);
  assert.equal(destroyed, 0);
  fence.resolve();
  await tick();
  assert.equal(destroyed, 1);
  scope.release();
  allocate().release();
  await tick();
  assert.equal(ledger.usage.allocatedBytes, 0);
  assert.equal(destroyed, 2);
});

test('probe reservations and jobs share the global queue without evicting an asset', async t => {
  const gate = Promise.withResolvers();
  const probe = new ProbeResources();
  const { manager, gpu } = setup(t, async (_, build) => {
    const asset = buffer(build, cubeBudget - 64);
    await gate.promise;
    return asset;
  });
  const lease = manager.acquire(request, noop);
  await tick();
  let starts = 0;
  const prepare = async build => { starts++; return buffer(build); };
  await assert.rejects(probe.refresh(gpu, 65, () => true, prepare), /resident budget/);
  const queued = probe.refresh(gpu, 64, () => true, prepare);
  const canceled = assert.rejects(queued, { name: 'AbortError' });
  const next = probe.refresh(gpu, 64, () => true, prepare);
  await canceled;
  assert.equal(starts, 0);
  gate.resolve();
  await next;
  assert.equal(starts, 1);
  assert.equal(lease.state.status, 'ready');
  assert.equal(manager.usage.residentBytes, cubeBudget);
  probe.clear();
  assert.equal(lease.state.resource.destroyed, 0);
  lease.release();
});

test('probe replacement detaches before reserving and retires only after the fence', async t => {
  const fence = Promise.withResolvers();
  const { manager, gpu } = setup(t, noop, device(fence.promise));
  const probe = new ProbeResources();
  const prepare = async build => buffer(build, cubeBudget);
  await probe.refresh(gpu, cubeBudget, () => true, prepare);
  const old = probe.binding;
  const next = probe.refresh(gpu, cubeBudget, () => true, prepare);
  assert.equal(probe.binding, undefined);
  await next;
  assert.notEqual(probe.binding, old);
  assert.equal(old.destroyed, 0);
  assert.equal(manager.usage.allocatedBytes, 2 * cubeBudget);
  const replacement = probe.binding;
  probe.clear();
  probe.clear();
  assert.equal(manager.usage.residentBytes, 0);
  fence.resolve();
  await tick();
  assert.equal(manager.usage.allocatedBytes, 0);
  assert.equal(old.destroyed, 1);
  assert.equal(replacement.destroyed, 1);
});

test('late probe success, failed filtering and stale revisions never publish', async t => {
  const { gpu, manager } = setup(t, noop);
  const probe = new ProbeResources();
  const late = Promise.withResolvers();
  const pending = probe.refresh(gpu, 64, () => true, async build => {
    const first = buffer(build);
    await late.promise;
    return first;
  });
  const canceled = assert.rejects(pending, { name: 'AbortError' });
  await tick();
  await probe.refresh(gpu, 64, () => true, async build => buffer(build));
  await canceled;
  const published = probe.binding;
  late.resolve();
  await tick();
  assert.equal(probe.binding, published);
  await assert.rejects(probe.refresh(gpu, 64, () => true, async build => {
    buffer(build);
    buffer(build, 32, 'temporary');
    throw new Error('filter failed');
  }), /filter failed/);
  assert.equal(probe.binding, undefined);
  let valid = true;
  await assert.rejects(probe.refresh(gpu, 64, () => valid, async build => {
    valid = false;
    return buffer(build);
  }), { name: 'AbortError' });
  await tick();
  assert.equal(probe.binding, undefined);
  assert.equal(manager.usage.allocatedBytes, 0);
});

test('device loss cancels pending and ready probes without automatic reconstruction', async t => {
  const { gpu } = setup(t, noop);
  const probe = new ProbeResources();
  let starts = 0;
  const gate = Promise.withResolvers();
  const pending = probe.refresh(gpu, 64, () => true, async () => {
    starts++;
    await gate.promise;
  });
  await tick();
  gpu.d.lose();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(probe.refresh(gpu, 64, () => true, noop), /device not set/);
  gpu.d = device();
  gate.resolve();
  await tick();
  assert.equal(probe.binding, undefined);
  assert.equal(starts, 1);
  await probe.refresh(gpu, 64, () => true, async build => buffer(build));
  const ready = probe.binding;
  gpu.d = device();
  assert.equal(probe.binding, undefined);
  await tick();
  assert.equal(ready.destroyed, 1);
});

test('retirement tracks each cleanup even when fences settle out of order or reject', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const fences = [first, second];
  const gpuDevice = { queue: { onSubmittedWorkDone: () => fences.shift().promise } };
  const ledger = new EnvironmentMemory();
  const scope = ledger.begin(gpuDevice, new globalThis.AbortController().signal);
  const temporary = buffer(scope.build, 16, 'temporary');
  const resident = buffer(scope.build);
  scope.finish();
  scope.release();
  let done = false;
  const pending = ledger.waitForRetirement().then(() => { done = true; });
  second.resolve();
  await tick();
  assert.equal(done, false);
  assert.equal(ledger.usage.allocatedBytes, 16);
  first.reject(new Error('Device lost'));
  await pending;
  assert.equal(ledger.usage.allocatedBytes, 0);
  assert.equal(temporary.destroyed + resident.destroyed, 2);
});
