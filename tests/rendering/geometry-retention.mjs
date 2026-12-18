/* global performance */
import { geometryManager as manager } from '../../src/Renderer/GeometryManager';
import { shapes } from '../../src/Renderer/Drawables/Shapes/ShapeRegistry';
import { meshFields } from '../../src/Inspector/Fields/ComponentFields';
import Scene from '../../src/Scene/Types/Scene';
import { check } from '../inspector/input.mjs';

const policies = [
  { limit: 0, byteLimit: 0 },
  { limit: 8, byteLimit: 512 * 1024 },
  { limit: 32, byteLimit: 512 * 1024 },
  { limit: 32, byteLimit: 1024 * 1024 },
];
const rounds = policies.length;
const panelBytes = 8936;

// Test-only interception of final release in the isolated saved-scene browser.
// The manager still owns its resource reference. Never hold a lease or batch.
async function trial({ limit, byteLimit }, run) {
  const { acquire, evictIfUnused } = manager;
  const idle = new Map();
  let bytes = 0;
  const stats = { limit, byteLimit, hits: 0, liveHits: 0, misses: 0, evictions: 0,
    peakEntries: 0, peakBytes: 0 };
  function take(entry) {
    bytes -= idle.get(entry);
    idle.delete(entry);
  }
  function evictOldest() {
    const oldest = idle.keys().next().value;
    take(oldest);
    evictIfUnused.call(manager, oldest);
  }
  manager.acquire = function(key, ...args) {
    const entry = this.entries.get(key);
    if (!entry) stats.misses++;
    else if (idle.has(entry)) {
      take(entry);
      stats.hits++;
    } else stats.liveHits++;
    return acquire.call(this, key, ...args);
  };
  manager.evictIfUnused = function(entry) {
    if (entry.users.size || !limit) return evictIfUnused.call(this, entry);
    check(!entry.batches.reservations.size && !entry.batches.resolved.size && !idle.has(entry),
      'Idle geometry retained a batch or was released twice');
    const r = entry.resource;
    const cpu = ['vertices', 'normals', 'texcoords', 'indices'].reduce((n, key) => n + r.data.byteLength(key), 0);
    const size = cpu + r.vertexBuffer.size + r.normalBuffer.size + r.texcoordBuffer.size + r.indexBuffer.size;
    if (size > byteLimit) return evictIfUnused.call(this, entry);
    while (idle.size >= limit || bytes + size > byteLimit) {
      evictOldest();
      stats.evictions++;
    }
    idle.set(entry, size);
    bytes += size;
    stats.peakEntries = Math.max(stats.peakEntries, idle.size);
    stats.peakBytes = Math.max(stats.peakBytes, bytes);
  };
  try {
    await run(stats, idle);
    return stats;
  } finally {
    // Both methods normally come from the prototype.
    delete manager.acquire;
    delete manager.evictIfUnused;
    while (idle.size) evictOldest();
  }
}

async function verifyLimits(checkBuffers) {
  // Five 12-segment boxes fit the byte budget. A hit promotes the first,
  // so adding a sixth must displace the second. An oversized mesh bypasses it.
  const stats = await trial({ limit: 32, byteLimit: 512 * 1024 }, async (stats, idle) => {
    function visit(width, bevelSegments = 12) {
      const lease = manager.acquireMesh({ ...shapes.box.defaults, width, bevelSegments, bevelRadius: 0.1 },
        0, () => {});
      lease.release();
      checkBuffers(idle.size, 0, 'Idle geometry only', idle);
    }
    for (let i = 1; i <= 5; i++) visit(i);
    visit(1);
    visit(6);
    visit(40, 64);
    check(idle.size === 5 && stats.evictions === 1, 'Geometry byte limit or oversized bypass failed');
    visit(1);
    visit(2);
  });
  check(stats.hits === 2 && stats.evictions === 2 && stats.peakBytes === 5 * 51272 * 2,
    'Expected least recently released geometry to be evicted');
  checkBuffers(0, 0, 'Retention pressure cleanup');
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : +((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1);
}

export async function measureRetention({ workshop, ready, draw, counts, checkBuffers }) {
  await verifyLimits(checkBuffers);
  const scene = await Scene.fromDescriptor(workshop);
  const results = [];
  try {
    const nodes = scene.root.children.map(rack => rack.children[0]);
    const [front, sibling] = nodes;
    await ready(scene, nodes);
    scene.renderScene();
    const shared = front.meshDrawable.drawable;
    await draw(100);
    async function measure(policy, key) {
      const bevel = key === 'bevelRadius';
      const steps = bevel ? 63 : 300;
      const requests = bevel ? steps : steps / 5;
      const capacity = Math.min(policy.limit, Math.floor(policy.byteLimit / (2 * panelBytes)));
      const expectedHits = bevel ? Math.min(31, capacity) : 0;
      const before = { ...counts };
      const result = await trial(policy, async (stats, idle) => {
        const edit = scene.beginPropertyEdit(front, meshFields[key].target(front.sceneObject.components.Mesh, front));
        let previewMs = 0;
        const start = performance.now();
        for (let i = 0; i < steps; i++) {
          const value = bevel ? (50 + Math.min(i, steps - 1 - i)) / 1000 : 1 + (i + 1) / steps;
          const then = performance.now();
          const accepted = edit.preview(value);
          previewMs += performance.now() - then;
          check(accepted, 'Retention preview failed');
          if (bevel || (i + 1) % 5 === 0) {
            await ready(scene, [front]);
            checkBuffers(2 + idle.size, 2, 'Retention preview', idle);
            check(front.meshRuntime.geometry[key] === value && sibling.meshDrawable.drawable === shared,
              'Stale preview or modified sibling');
            if (bevel) await draw(100, 2);
          }
        }
        stats.ms = performance.now() - start;
        stats.previewMs = previewMs;
        edit.cancel();
        await ready(scene, [front]);
        check(front.meshDrawable.drawable === shared && !scene.canUndoScene, 'Cancel lost original');
        checkBuffers(1 + idle.size, 1, 'Retention cancel', idle);
      });
      const builds = counts.builds - before.builds;
      const uploads = counts.bytes - before.bytes;
      check(result.hits === expectedHits && result.liveHits === 1 && result.misses === requests - expectedHits &&
        result.peakEntries === capacity && result.evictions === (capacity ? builds - capacity : 0) &&
        result.peakBytes === capacity * 2 * panelBytes && builds === result.misses &&
        uploads === builds * panelBytes && counts.buffers - before.buffers === builds * 4 &&
        counts.writes === before.writes,
        'Unexpected retention counters ' + JSON.stringify({ key, result, builds, uploads }));
      checkBuffers(1, 1, 'Retention flush');
      const { ms, previewMs, ...stats } = result;
      return { ms, previewMs, counters: { key, ...stats, builds, uploads } };
    }
    // Rotate order to spread warm-up and scheduling effects across policies.
    for (const key of ['bevelRadius', 'width']) {
      const samples = policies.map(() => []);
      for (let round = 0; round < rounds; round++) {
        for (let i = 0; i < policies.length; i++) {
          const index = (i + round) % policies.length;
          samples[index].push(await measure(policies[index], key));
        }
      }
      for (const runs of samples) {
        const times = runs.map(run => +run.ms.toFixed(1));
        const previewTimes = runs.map(run => +run.previewMs.toFixed(1));
        results.push({ ...runs[0].counters, times, previewTimes,
          medianMs: median(times), previewMedianMs: median(previewTimes) });
      }
    }
  } finally {
    scene.dispose();
  }
  checkBuffers(0, 0, 'Retention experiment disposal');
  return { rounds, results };
}
