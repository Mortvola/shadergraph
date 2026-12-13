import { mat4, vec3, type Vec3 } from 'wgpu-matrix';
import type Mesh from '../Drawables/Mesh';
import { gpu } from '../Gpu';
import { pointShadowNear, pointShadowResolution } from '../PointShadowSettings';
import type { ShadowInstanceRange } from './DeferredRenderPass';
import ShadowDepthPass from './ShadowDepthPass';

const faces = [
  { direction: [1, 0, 0], up: [0, -1, 0] },
  { direction: [-1, 0, 0], up: [0, -1, 0] },
  { direction: [0, 1, 0], up: [0, 0, 1] },
  { direction: [0, -1, 0], up: [0, 0, -1] },
  { direction: [0, 0, 1], up: [0, -1, 0] },
  { direction: [0, 0, -1], up: [0, -1, 0] },
];

function createCubeDepth(size: number) {
  return gpu.device.createTexture({
    label: 'Point light shadow cubemap',
    size: { width: size, height: size, depthOrArrayLayers: faces.length },
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
}

let disabledView: GPUTextureView | undefined;

export function getDisabledPointShadowView() {
  return disabledView ??= createCubeDepth(1).createView({ dimension: 'cube' });
}

type Casters = ReadonlyMap<Mesh, readonly ShadowInstanceRange[]>;

type CachedMesh = {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
  matrices: Float32Array;
};

const matrixSize = 16;

export default class PointShadowPass {
  private readonly texture = createCubeDepth(pointShadowResolution);
  readonly view = this.texture.createView({ dimension: 'cube' });

  private readonly layers: ReturnType<ShadowDepthPass['createLayer']>[];
  private cachedPosition?: Vec3;
  private cachedDistance?: number;
  private cachedCasters = new Map<Mesh, CachedMesh>();

  constructor(private readonly depthPass: ShadowDepthPass) {
    this.layers = faces.map((_, index) => depthPass.createLayer(this.texture, index));
  }

  destroy() {
    this.texture.destroy();
    for (const { matrixBuffer } of this.layers) matrixBuffer.destroy();
    this.invalidate();
  }

  invalidate() {
    this.cachedPosition = undefined;
    this.cachedDistance = undefined;
    this.cachedCasters.clear();
  }

  private matchesCache(casters: Casters, position: Vec3, distance: number): boolean {
    const cached = this.cachedPosition;
    if (!cached || cached[0] !== position[0] || cached[1] !== position[1] || cached[2] !== position[2]
      || this.cachedDistance !== distance || this.cachedCasters.size !== casters.size) {
      return false;
    }

    for (const [mesh, ranges] of casters) {
      const entry = this.cachedCasters.get(mesh);
      if (!entry || entry.vertexBuffer !== mesh.vertexBuffer || entry.indexBuffer !== mesh.indexBuffer
        || entry.indexCount !== mesh.mesh.indexes.length) {
        return false;
      }

      let offset = 0;
      for (const { firstInstance, count } of ranges) {
        const start = firstInstance * matrixSize;
        const end = start + count * matrixSize;
        for (let i = start; i < end; i++) {
          if (mesh.modelMatrices[i] !== entry.matrices[offset++]) {
            return false;
          }
        }
      }
      if (offset !== entry.matrices.length) {
        return false;
      }
    }
    return true;
  }

  private rememberCasters(casters: Casters, lightPosition: Vec3, distance: number) {
    this.cachedDistance = distance;
    this.cachedPosition = vec3.create(lightPosition[0], lightPosition[1], lightPosition[2]);
    this.cachedCasters.clear();

    for (const [mesh, ranges] of casters) {
      const matrices = new Float32Array(ranges.reduce((size, range) => size + range.count * matrixSize, 0));
      let offset = 0;
      for (const { firstInstance, count } of ranges) {
        const start = firstInstance * matrixSize;
        const length = count * matrixSize;
        matrices.set(mesh.modelMatrices.subarray(start, start + length), offset);
        offset += length;
      }
      this.cachedCasters.set(mesh, {
        vertexBuffer: mesh.vertexBuffer,
        indexBuffer: mesh.indexBuffer,
        indexCount: mesh.mesh.indexes.length,
        matrices,
      });
    }
  }

  render(
    encoder: GPUCommandEncoder,
    casters: Casters,
    lightPosition: Vec3,
    distance: number,
    recordTiming?: () => { first: GPURenderPassTimestampWrites; last: GPURenderPassTimestampWrites },
  ) {
    if (this.matchesCache(casters, lightPosition, distance)) {
      return;
    }
    const projection = mat4.perspective(Math.PI / 2, 1, pointShadowNear, distance);
    // Cube face texture coordinates increase downwards, opposite to clip-space Y.
    projection[5] *= -1;
    const timing = recordTiming?.();
    const viewProjection = new Float32Array(16);
    this.layers.forEach((layer, index) => {
      const { direction, up } = faces[index];
      const view = mat4.lookAt(lightPosition, vec3.add(lightPosition, direction), up);
      mat4.multiply(projection, view, viewProjection);
      gpu.device.queue.writeBuffer(layer.matrixBuffer, 0, viewProjection);
      const timestampWrites = index === 0 ? timing?.first
        : index === this.layers.length - 1 ? timing?.last : undefined;
      this.depthPass.renderLayer(encoder, layer, casters, `Point light shadow face ${index + 1}`, timestampWrites);
    });
    this.rememberCasters(casters, lightPosition, distance);
  }
}
