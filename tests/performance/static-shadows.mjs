/* global window, performance */
import ShadowCasterCache from '../../src/Renderer/RenderPasses/ShadowCasterCache';
import { drawable } from './room-fixture.mjs';
import { recordLayers } from './shadow-updates.mjs';
import { stats } from './frame-times.mjs';
import { check } from '../inspector/input.mjs';
import { measureTable } from './table-baseline.mjs';
import { measureMotion } from './table-review.mjs';

// Repeat the actual comparison loop outside playback. Do not count scene
// traversal, encoding, GPU execution or the timing wrapper in the host trial.
async function comparisonCost({ draw }) {
  const prototype = ShadowCasterCache.prototype;
  const update = prototype.update;
  const calls = [];
  prototype.update = function(casters, views, reset) {
    calls.push(() => update.call(this, casters, views, false));
    return update.call(this, casters, views, reset);
  };
  try {
    await draw();
  } finally {
    prototype.update = update;
  }
  check(calls.length === 3, 'Expected three local light caches');
  const samples = [];
  for (let i = 0; i < 12; i++) {
    const start = performance.now();
    for (let j = 0; j < 50; j++) {
      for (const run of calls) check(!run(), 'Rechecking unchanged casters dirtied depth');
    }
    if (i) samples.push((performance.now() - start) / 50);
  }
  return stats(samples);
}

async function copyCost({ device, renderer }) {
  const depth = renderer.pointShadows[0].depthPass;
  const layers = [...renderer.pointShadows.flatMap(p => p.layers), renderer.spotShadows.layer].filter(l => l.fixed);
  check(layers.length === 5, 'Expected four point faces and one spot layer');
  const samples = [];
  for (let i = 0; i < 12; i++) {
    const start = performance.now();
    const encoder = device.createCommandEncoder();
    for (let j = 0; j < 10; j++) for (const layer of layers) depth.restoreFixed(encoder, layer);
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    if (i) samples.push((performance.now() - start) / 10);
  }
  // The copied layers no longer include movable casters.
  for (const pass of [...renderer.pointShadows, renderer.spotShadows]) pass.invalidate();
  check(!depth.cachedBytes, 'Cached textures retained after invalidation');
  return stats(samples);
}

async function warmChecks({ renderer, study, draw, copy }, table) {
  const passes = [...renderer.pointShadows, renderer.spotShadows];
  const root = name => study.scene.root.children.find(n => n.sceneObject.name.get() === name);
  const bench = root('Piano bench');
  const lamp = root('Entrance fixture 3000 K');
  const caster = study.nodes.find(n => n.isAncestor(bench) && drawable(n).castShadows);
  const pose = table.beginPosePreview();
  const [x, y, z] = table.transformRuntime.position;
  const move = dx => check(pose.update([x + dx, y, z], table.transformRuntime.rotation), 'Lost table preview');
  const cases = {
    motion: () => move(-0.15),
    hidden: () => { table.transformRuntime.enabled = false; },
    ancestor: () => bench.transformRuntime.translateBy(0.25, 0, 0),
    caster: () => { drawable(caster).castShadows = false; },
    light: () => lamp.transformRuntime.translateBy(0, 0, 0.1),
    mobility: () => caster.sceneObject.updateComponent('Transform', { static: false }, false),
  };
  const checks = {};
  try {
    for (const [name, change] of Object.entries(cases)) {
      move(0);
      await draw();
      move(0.15);
      await draw();
      move(0.075);
      const warm = await recordLayers(renderer, draw);
      check(warm.some(l => l.mode === 'load') && !warm.some(l => l.mode === 'fixed'), 'No warm reuse');
      change();
      const layers = await recordLayers(renderer, () => draw(true));
      const actual = copy.toDataURL();
      for (const pass of passes) pass.invalidate();
      const filter = ShadowCasterCache.prototype.forLayer;
      try {
        ShadowCasterCache.prototype.forLayer = all => all;
        await draw(true);
        check(copy.toDataURL() === actual, 'Warm shadow mismatch at ' + name);
      } finally {
        ShadowCasterCache.prototype.forLayer = filter;
      }
      checks[name] = { layers: layers.length, restored: layers.filter(l => l.mode === 'load').length };
      table.transformRuntime.enabled = true;
      bench.resetRuntime();
      lamp.resetRuntime();
      drawable(caster).castShadows = true;
      caster.sceneObject.updateComponent('Transform', { static: true }, false);
    }
  } finally {
    pose.release();
  }
  return checks;
}

window.staticShadows = async reverse => {
  const { views, results, marked } = await measureTable(1205, async (room, table) => {
    const { renderer, study } = room;
    const depth = renderer.pointShadows[0].depthPass;
    const limit = depth.cacheBudget;
    const results = {};
    const fixed = study.nodes.filter(node => node !== table && !node.isAncestor(table));
    const modes = ['cached', 'revisions', 'original'];
    for (const mode of reverse ? modes.reverse() : modes) {
      for (const pass of [...renderer.pointShadows, renderer.spotShadows]) pass.invalidate();
      check(!depth.cachedBytes, 'Static layers leaked');
      depth.cacheBudget = mode === 'cached' ? limit : 0;
      for (const node of fixed) node.sceneObject.updateComponent('Transform', { static: mode !== 'original' }, false);
      const stats = await measureMotion(room, table, true);
      const comparison = await comparisonCost(room);
      const bytes = depth.cachedBytes;
      const extra = mode === 'cached' ? { copy: await copyCost(room), warm: await warmChecks(room, table) } : {};
      results[mode] = { ...stats, bytes, comparison, ...extra };
    }
    return { results, marked: fixed.length };
  });
  return { results, marked, views: views.map(({ name, image }) => ({ name, image })) };
};
