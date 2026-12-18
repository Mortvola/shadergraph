/* global performance, setTimeout */
import { maxInstances } from '../../src/Renderer/Constants';
import { check } from '../inspector/input.mjs';

// Reference partition for one frame of visible placements. Keep this independent
// of production batching so its result can be compared with actual submissions.
// Object identity covers the complete effective material and device-local geometry.
// No shader parameter comparison or authored property lookup is needed.
export function expectedMeshBatches(components) {
  const groups = [];
  const surfaces = new Map();
  for (const component of components) {
    const { drawable, material, materialRuntime, emitter } = component;
    const slot = materialRuntime?.slot;
    if ((slot !== 'Mesh' && slot !== 'Cube') || emitter || material.decal || material.pipeline.settings.transparent) {
      // Leave these placements on their existing paths, in input order.
      groups.push([component]);
      continue;
    }
    let materials = surfaces.get(drawable.vertexBuffer);
    if (!materials) surfaces.set(drawable.vertexBuffer, materials = new Map());
    let group = materials.get(material);
    if (!group || group.length === maxInstances) {
      materials.set(material, group = []);
      groups.push(group);
    }
    group.push(component);
  }
  return groups;
}

function verifyBoundaries(component) {
  const { drawable, material, materialRuntime } = component;
  const placement = { drawable, material, materialRuntime };
  const samePipeline = { ...material };
  const transparent = { ...material, pipeline: { ...material.pipeline, settings: { transparent: true } } };
  for (const change of [
    { material: samePipeline }, { material: transparent }, { material: { ...material, decal: true } },
    { emitter: {} }, { materialRuntime: undefined }, { materialRuntime: { slot: 'ParticleSystem' } },
  ]) {
    const a = { ...placement, ...change };
    const b = { ...placement, ...change };
    const groups = expectedMeshBatches([placement, a, b]);
    if (change.material === samePipeline) {
      check(groups.length === 2 && groups[1].length === 2, 'Pipeline identity merged distinct materials');
    } else {
      check(groups.length === 3 && groups[1][0] === a && groups[2][0] === b, 'Excluded placements regrouped');
    }
  }
  const many = Array.from({ length: maxInstances + 1 }, () => ({ ...placement }));
  const groups = expectedMeshBatches(many);
  check(groups.length === 2 && groups[0].length === maxInstances && groups[1].length === 1 &&
    groups.flat().every((item, i) => item === many[i]), 'Capacity split lost or reordered a placement');
}

// Three simultaneously visible placements share one material asset and one unit
// surface. Exercise actual WebGPU output while the reference groups split and rejoin.
export async function verifyMeshBatches({ makeNode, parent, box, draw, expectPixel, renderer }) {
  const left = makeNode(20, { Transform: { translate: [-1.4, 0, 0] },
    Mesh: { materialId: 2, castShadows: false } });
  const right = makeNode(21, { Transform: { translate: [1.4, 0, 0] }, Cube: { materialId: 2 } });
  parent.addNode(left);
  parent.addNode(right);
  const shadows = renderer.directionalShadows;
  const render = shadows.render;
  try {
    const deadline = performance.now() + 10000;
    while ([box, left, right].some(node => node.meshLoading)) {
      check(performance.now() < deadline, 'Timed out loading batching fixtures');
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    const components = [left.meshDrawable, box.cubeDrawable, right.cubeDrawable];
    const surface = components[0].drawable.vertexBuffer;
    const white = [255, 255, 255], red = [255, 0, 0], green = [0, 255, 0];
    const live = left.meshRuntime.material;
    const tint = live.parameter('tint');
    const animation = right.cubeRuntime.material;
    const key = 'material:Cube:2:color:tint';
    verifyBoundaries(components[0]);
    components[0].color.set([0.25, 0.5, 0.75, 1]);
    components[2].color.set([0.75, 0.5, 0.25, 1]);

    let shadowMask;
    shadows.render = function(encoder, casters, ...args) {
      shadowMask = components.map(c => (casters.get(c.drawable) ?? []).some(({ firstInstance, count }) =>
        c.instanceIndex >= firstInstance && c.instanceIndex < firstInstance + count));
      return render.call(this, encoder, casters, ...args);
    };
    async function frame(label, sizes, colors) {
      shadowMask = undefined;
      const samples = [];
      await draw(0, true, sample => {
        for (const x of [-1.4, 0, 1.4]) samples.push(sample(x));
      });
      const groups = expectedMeshBatches(components);
      check(groups.map(group => group.length).join() === sizes.join(), label + ' incorrect effective materials');
      check(new Set(components.map(c => c.drawable)).size === groups.length &&
        groups.every(group => group.every(c => c.drawable === group[0].drawable)),
        label + ' submitted incompatible groups');
      check(shadowMask?.join() === 'false,true,true', label + ' misplaced shadow flags');
      for (const [i, node] of [left, box, right].entries()) {
        const c = components[i];
        check(c.drawable.vertexBuffer === surface, label + ' rebuilt geometry');
        const color = c.drawable.instanceInfo.views[c.instanceIndex].color;
        check(c.color.every((value, channel) => value === color[channel]), label + ' misplaced instance color');
        const hit = parent.renderNode.modelHitTest([(i - 1) * 1.4, 1, 4, 1], [0, 0, -1, 0]);
        check(hit?.node === node.renderNode, label + ' picked wrong placement ' + i);
        expectPixel(label + ' placement ' + i, samples[i], colors[i]);
      }
    }
    await frame('Shared asset', [3], [white, white, white]);
    tint.value = [1, 0, 0, 1];
    await frame('Script override', [1, 2], [red, white, white]);
    animation.setPose({ [key]: [0, 1, 0, 1] });
    await frame('Animated override', [1, 1, 1], [red, white, green]);
    animation.setPose({ [key]: [1, 0, 0, 1] });
    await frame('Equal independent overrides', [1, 1, 1], [red, white, red]);
    tint.reset();
    await frame('Script reset', [2, 1], [white, white, red]);
    animation.setPose();
    await frame('Animation released', [3], [white, white, white]);

    // Simulate a shader refresh between submissions without altering the
    // actual GPU pipeline. Test the production selector for both exclusions.
    const original = components[0].material;
    for (const ordered of [
      { ...original, decal: true },
      { ...original, pipeline: { ...original.pipeline, settings: { transparent: true } } },
    ]) {
      for (const c of components) c.material = ordered;
      const isolated = components.map(c => c.batchFor(ordered));
      check(new Set(isolated).size === components.length && isolated.every(b => b.vertexBuffer === surface),
        'Ordered material shared an instance batch or lost geometry');
      for (const c of components) c.material = original;
      await frame('Restored opaque material', [3], [white, white, white]);
    }
  } finally {
    shadows.render = render;
    for (const node of [left, right]) {
      node.detachSelf();
      node.releaseBindings();
    }
  }
}
