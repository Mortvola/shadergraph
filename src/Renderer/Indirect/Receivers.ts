import { descendants, referenceKey } from '../../Scene/SceneObjectReference';
import type SceneNode from '../../Scene/Types/SceneNode';
import { reflected } from '../Drawables/Mesh';
import type { GeometryData } from '../Drawables/Geometry';
import type { IndirectBake } from './Bake';
import type { ReceiverBinding } from '../Drawables/LightmapAtlas';
import { bindGroups } from '../BindGroups';
import { receiverShader } from './ReceiverShader';

type Batch = {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  format: GPUIndexFormat;
  count: number;
  first: number;
  instances: number;
  reversed: boolean;
};

type Placement = { node: SceneNode; binding: ReceiverBinding };
type Upload = (data: Float32Array | Uint32Array | Uint16Array, usage: GPUBufferUsageFlags) => GPUBuffer;

export function resolveReceivers(root: SceneNode, bake: IndirectBake) {
  const sources = new Map(bake.receivers.map(r => [r.key,r]));
  const found = new Map<string, SceneNode>();
  for (const { node, address } of descendants(root, false)) {
    const key = referenceKey(address);
    if (!bake.atlas.placements.has(key)) continue;
    if (found.has(key)) throw new Error('Ambiguous lightmap placement');
    found.set(key,node);
  }
  const groups = new Map<GeometryData, Placement[]>();
  for (const [key, binding] of bake.atlas.placements) {
    if (!binding.bindings.some(b => typeof b.tile !== 'string')) continue;
    const node = found.get(key);
    const source = sources.get(key);
    const geometry = node?.meshDrawable?.drawable.resource?.data;
    if (!node || !geometry || !node.renderNode.isStatic || !node.renderNode.active ||
        !binding.geometry || geometry !== source?.geometry ||
        node.renderNode.transform.some((x,i) => x !== source.transform[i])) throw new Error('Stale lightmap placement');
    if (!groups.has(geometry)) groups.set(geometry, []);
    groups.get(geometry)!.push({ node, binding });
  }
  return groups;
}

// A shared seam-split stream per geometry. Placement records select the
// contiguous chart transforms. Neither material batches nor their slots
// participate in this lookup.
export async function prepareReceivers(device: GPUDevice, groups: ReturnType<typeof resolveReceivers>,
  view: GPUTextureView, upload: Upload) {
  const transforms: number[] = [], tiles: number[] = [], offsets: number[] = [];
  const batches: Batch[] = [];
  const checks: { node: SceneNode; mesh: GeometryData; revision: number }[] = [];
  for (const [mesh, entries] of groups) {
    const charts = entries[0].binding.geometry!;
    const { uv, indices, sourceVertices } = charts.copyStreams();
    const positions = new Float32Array(mesh.vertexCount*4);
    mesh.copyTo('vertices', positions.buffer);
    const stream = new Float32Array(sourceVertices.length*7);
    const ids = new Uint32Array(stream.buffer);
    charts.charts.forEach(({ firstVertex, vertexCount }, chart) => {
      for (let i = firstVertex; i < firstVertex+vertexCount; i++) {
        const v = sourceVertices[i]*4;
        stream.set(positions.subarray(v,v+4), i*7);
        stream[i*7+4] = uv[i*2];
        stream[i*7+5] = uv[i*2+1];
        ids[i*7+6] = chart;
      }
    });
    const vertices = upload(stream, GPUBufferUsage.VERTEX);
    const indexed = upload(indices, GPUBufferUsage.INDEX);
    const format = indices instanceof Uint16Array ? 'uint16' : 'uint32';
    for (const reversed of [false,true]) {
      const first = offsets.length;
      for (const { node, binding } of entries) {
        const render = node.renderNode;
        if (reflected(render.transform) !== reversed) continue;
        checks.push({ node, mesh, revision: render.worldRevision });
        transforms.push(...render.transform);
        offsets.push(tiles.length/4);
        for (const { tile } of binding.bindings) {
          if (typeof tile === 'string') tiles.push(0,0,0,0);
          else tiles.push(...tile.scale,...tile.offset);
        }
      }
      if (offsets.length > first) batches.push({ vertices, indices: indexed, format, reversed,
        count: indices.length, first, instances: offsets.length-first });
    }
  }
  const starts = upload(new Uint32Array(offsets), GPUBufferUsage.VERTEX);
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ...[2,3].map(binding => ({ binding, visibility: GPUShaderStage.VERTEX,
      buffer: { type: 'read-only-storage' as const } })),
  ] });
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
  const group = device.createBindGroup({ layout, entries: [
    { binding: 0, resource: view },
    { binding: 1, resource: sampler },
    { binding: 2, resource: { buffer: upload(new Float32Array(transforms), GPUBufferUsage.STORAGE) } },
    { binding: 3, resource: { buffer: upload(new Float32Array(tiles), GPUBufferUsage.STORAGE) } },
  ] });
  const module = device.createShaderModule({ code: receiverShader });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroups.getBindGroupLayout0(),layout] });
  const pipelines = await Promise.all((['ccw','cw'] as const).map(frontFace => device.createRenderPipelineAsync({
    layout: pipelineLayout,
    vertex: { module, buffers: [
      { arrayStride: 28, attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x4' },
        { shaderLocation: 1, offset: 16, format: 'float32x2' },
        { shaderLocation: 2, offset: 24, format: 'uint32' },
      ] },
      { arrayStride: 4, stepMode: 'instance', attributes: [{ shaderLocation: 3, offset: 0, format: 'uint32' }] },
    ] },
    fragment: { module, targets: [{ format: 'rgba16float' }] },
    primitive: { frontFace, cullMode: 'back' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'equal' },
  })));
  return {
    draws: batches.length,
    current() {
      for (let i = 0; i < checks.length; i++) {
        const entry = checks[i], r = entry.node.renderNode;
        if (!r.active || !r.isStatic || entry.node.meshDrawable?.drawable.resource?.data !== entry.mesh) return false;
        if (r.worldRevision !== entry.revision) {
          // A playback reset may invalidate transforms without moving the placement.
          const m = r.transform;
          for (let k = 0; k < 16; k++) if (m[k] !== transforms[16*i+k]) return false;
          entry.revision = r.worldRevision;
        }
      }
      return true;
    },
    render(encoder: GPUCommandEncoder, frame: GPUBindGroup, depth: GPUTextureView, target: GPUTextureView) {
      const pass = encoder.beginRenderPass({ label: 'Lightmap receivers',
        colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth, depthReadOnly: true },
      });
      pass.setBindGroup(0,frame);
      pass.setBindGroup(1,group);
      pass.setVertexBuffer(1,starts);
      for (const batch of batches) {
        pass.setPipeline(pipelines[+batch.reversed]);
        pass.setVertexBuffer(0,batch.vertices);
        pass.setIndexBuffer(batch.indices,batch.format);
        pass.drawIndexed(batch.count,batch.instances,0,0,batch.first);
      }
      pass.end();
    },
  };
}
