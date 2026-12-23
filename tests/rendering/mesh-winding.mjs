import Mesh from '../../src/Renderer/Drawables/Mesh';
import Material from '../../src/Renderer/Materials/Material';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';
import { textureManager } from '../../src/Renderer/Textures/TextureManager';
import { mat4 } from 'wgpu-matrix';
import { maxInstances } from '../../src/Renderer/Constants';
import { check } from '../inspector/input.mjs';

// Test-only model for one already resolved, capacity-limited batch. Evaluate
// world matrices independently of the renderer's packed matrix determinant.
function expectedWindingDraws(batch) {
  if (!batch.length) return [];
  check(batch.length <= maxInstances, 'Partition by capacity before winding');
  const { material } = batch[0];
  const { settings, mirroredPipeline } = material.pipeline;
  if (!mirroredPipeline) return [batch];
  const reorder = !material.decal && !settings.transparent && settings.depthWriteEnabled !== false &&
    batch.every(c => c.geometryLease && !c.emitter && ['Mesh', 'Cube'].includes(c.materialRuntime?.slot));
  const draws = [];
  const byWinding = new Map();
  // A stable partition keeps the first encountered winding first.
  let previous;
  for (const component of batch) {
    const mirrored = mat4.determinant(component.renderNode.transform) < 0;
    let draw = reorder ? byWinding.get(mirrored) : mirrored === previous ? draws.at(-1) : undefined;
    if (!draw) {
      draw = [];
      draws.push(draw);
      byWinding.set(mirrored, draw);
    }
    draw.push(component);
    previous = mirrored;
  }
  return draws;
}

export function projectedWindingDraws(batches) {
  return batches.reduce((count, batch) => count + expectedWindingDraws(batch).length, 0);
}

function verifyOrdering(material) {
  const identity = mat4.identity();
  const reflected = mat4.scaling([-1, 2, 1]);
  const parent = mat4.rotateZ(reflected, Math.PI / 4);
  const twice = mat4.multiply(parent, reflected);
  const singular = mat4.scaling([0, -1, 1]);
  const batch = [parent, identity, reflected, twice, singular].map((transform, i) => ({
    i, material, geometryLease: {}, materialRuntime: { slot: i % 2 ? 'Cube' : 'Mesh' }, renderNode: { transform },
  }));
  const order = items => expectedWindingDraws(items).map(draw => draw.map(c => c.i).join('')).join('/');
  check(order(batch) === '02/134', 'Lost parent reflection, double reflection or singular transform');
  const pipeline = material.pipeline;
  const settings = changes => ({
    ...material, pipeline: { ...pipeline, settings: { ...pipeline.settings, ...changes } },
  });
  for (const change of [
    { material: settings({ transparent: true }) }, { material: settings({ depthWriteEnabled: false }) },
    { material: { ...material, decal: true } }, { emitter: {} }, { geometryLease: undefined },
    { materialRuntime: undefined }, { materialRuntime: { slot: 'ParticleSystem' } },
  ]) {
    check(order(batch.map(c => ({ ...c, ...change }))) === '0/1/2/34', 'Reordered an excluded batch');
  }
  const insensitive = { ...material, pipeline: { ...pipeline, mirroredPipeline: undefined } };
  check(order(batch.map(c => ({ ...c, material: insensitive }))) === '01234', 'Split a winding-insensitive batch');
}

// Exercise the actual render pass and count writes per buffer, independently
// of the reference partition. Verify ranges and final placement indices.
export async function verifyMeshWinding({ box, left, right, frame, writes }) {
  const nodes = [box, left, right];
  const components = nodes.map(node => node.meshDrawable);
  const shared = components[0].drawable;
  verifyOrdering(components[0].material);
  const buffers = [shared.modelMatrixBuffer, shared.inverseModelMatrixBuffer, shared.instanceColorBuffer];
  const packed = [new Uint32Array(shared.modelMatrices.buffer, 0, 48),
    new Uint32Array(shared.inverseModelMatrices.buffer, 0, 48),
    new Uint32Array(shared.instanceInfo.arrayBuffer, 0, 24)];
  const render = shared.render;
  const ranges = [];
  shared.render = function(pass, first = 0, count = this.numInstances) {
    ranges.push([first, count]);
    return render.call(this, pass, first, count);
  };
  try {
    const white = [255, 255, 255];
    for (const [signs, target] of [
      ['+++', 1], ['---', 1], ['+--', 2], ['-++', 2], ['+-+', 2], ['-+-', 2],
    ]) {
      nodes.forEach((node, i) => node.transformRuntime.setScale(signs[i] === '-' ? -1 : 1, 1, 1));
      const before = buffers.map(b => writes.get(b));
      const previous = packed.map(words => words.slice());
      ranges.length = 0;
      await frame('Winding ' + signs, [3], [white, white, white]);
      const runs = expectedWindingDraws(components);
      check(runs.length === target && ranges.length === target, signs + ' unexpected winding draw count');
      let offset = 0;
      for (const [i, run] of runs.entries()) {
        const [first, count] = ranges[i];
        check(first === offset && count === run.length, signs + ' wrong instance range');
        for (const component of run) {
          check(component.drawable === shared && component.instanceIndex === offset &&
            shared.modelMatrices[offset * 16] === component.renderNode.transform[0], signs + ' misplaced transform');
          offset++;
        }
      }
      for (const [i, buffer] of buffers.entries()) {
        const changed = packed[i].some((word, j) => word !== previous[i][j]);
        check(writes.get(buffer) === before[i] + Number(changed), signs + ' unexpected instance uploads');
      }
    }
  } finally {
    delete shared.render;
    for (const node of nodes) node.transformRuntime.setScale(1, 1, 1);
  }
}

// Capture actual draw order for +,-,+ through each order-sensitive pass.
// The depth-write-disabled material shares storage but must keep three runs.
export async function verifyOrderedDraws({ box, left, right, draw, device, expectPixel }) {
  const components = [box, left, right].map(n => n.meshDrawable);
  const original = components[0].material;
  const surface = components[0].drawable;
  const render = Mesh.prototype.render;
  const positions = [];
  const textureId = -100;
  textureManager.textures.set(textureId, { texture: textureManager.getFallbackTexture() });
  Mesh.prototype.render = function(pass, first = 0, count = this.numInstances) {
    if (this.vertexBuffer === surface.vertexBuffer) {
      for (let i = first; i < first + count; i++) positions.push(Math.round(this.modelMatrices[16 * i + 12] * 10));
    }
    return render.call(this, pass, first, count);
  };
  try {
    left.transformRuntime.setScale(-1, 1, 1);
    for (const [label, shaderDescriptor, batches] of [
      ['No depth writes', { ...litDescriptor, depthWriteEnabled: false }, 1],
      ['Transparent', {
        ...litDescriptor, lit: false, transparent: true, cullMode: 'back', depthWriteEnabled: false,
      }, 3],
      ['Decal', { type: 'Decal' }, 3],
    ]) {
      const material = await Material.create(surface.type, surface.vertexProperties, {
        shaderDescriptor, properties: [{ name: 'albedo', value: { dataType: 'texture2D', value: textureId } }],
      });
      for (const c of components) c.material = material;
      positions.length = 0;
      device.pushErrorScope('validation');
      await draw(0, batches === 1);
      const error = await device.popErrorScope();
      check(!error, label + ' ' + error?.message);
      check(new Set(components.map(c => c.drawable)).size === batches, label + ' unexpected batch sharing');
      check(positions.join() === '0,-14,14', label + ' reordered placements ' + positions);
      if (material.decal) {
        // Put the white cube's front face inside the magenta projector.
        box.cubeDrawable.material = original;
        right.cubeDrawable.material = original;
        left.transformRuntime.setPosition(0, 0, 0);
        for (const sign of [1, -1]) {
          left.transformRuntime.setScale(sign, 1, 2);
          expectPixel('Decal projection ' + sign, await draw(0, true), [255, 0, 255]);
        }
      }
    }
  } finally {
    Mesh.prototype.render = render;
    textureManager.textures.delete(textureId);
    left.transformRuntime.setPosition(-1.4, 0, 0);
    left.transformRuntime.setScale(1, 1, 1);
    for (const c of components) c.material = original;
  }
}
