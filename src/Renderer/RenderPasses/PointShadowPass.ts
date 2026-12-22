import { mat4, vec3, type Vec3 } from 'wgpu-matrix';
import { gpu } from '../Gpu';
import { pointShadowNear, pointShadowResolution } from '../PointShadowSettings';
import ShadowCasterCache, { shadowPlanes, type ShadowCasters } from './ShadowCasterCache';
import type ShadowDepthPass from './ShadowDepthPass';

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
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
}

let disabledView: GPUTextureView | undefined;
gpu.onDeviceInvalidated(() => { disabledView = undefined; });

export function getDisabledPointShadowView() {
  return disabledView ??= createCubeDepth(1).createView({ dimension: 'cube' });
}

export default class PointShadowPass {
  private readonly texture = createCubeDepth(pointShadowResolution);
  readonly view = this.texture.createView({ dimension: 'cube' });

  private readonly layers: ReturnType<ShadowDepthPass['createLayer']>[];
  private readonly views: Float64Array[] = [];
  private cachedPosition?: Vec3;
  private cachedDistance?: number;
  private readonly cachedCasters = new ShadowCasterCache();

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
    for (const layer of this.layers) this.depthPass.releaseFixed(layer);
  }

  render(
    encoder: GPUCommandEncoder,
    casters: ShadowCasters,
    lightPosition: Vec3,
    distance: number,
    recordTiming?: () => { first: GPURenderPassTimestampWrites; last: GPURenderPassTimestampWrites },
  ) {
    const cached = this.cachedPosition;
    const reset = !cached || cached[0] !== lightPosition[0] || cached[1] !== lightPosition[1]
      || cached[2] !== lightPosition[2] || this.cachedDistance !== distance;
    if (reset) {
      const projection = mat4.perspective(Math.PI / 2, 1, pointShadowNear, distance);
      // Cube face texture coordinates increase downwards, opposite to clip-space Y.
      projection[5] *= -1;
      const viewProjection = new Float32Array(16);
      this.layers.forEach((layer, index) => {
        const { direction, up } = faces[index];
        const view = mat4.lookAt(lightPosition, vec3.add(lightPosition, direction), up);
        mat4.multiply(projection, view, viewProjection);
        this.views[index] = shadowPlanes(viewProjection);
        gpu.device.queue.writeBuffer(layer.matrixBuffer, 0, viewProjection);
      });
    }

    const dirty = this.cachedCasters.update(casters, this.views, reset);
    if (!dirty) return;
    const timing = recordTiming?.();
    const first = 31 - Math.clz32(dirty & -dirty);
    const last = 31 - Math.clz32(dirty);
    for (let index = first; index <= last; index++) {
      if (!(dirty & (1 << index))) continue;
      const timestampWrites = first === last && timing ? { ...timing.first, ...timing.last }
        : index === first ? timing?.first : index === last ? timing?.last : undefined;
      this.depthPass.renderLocal(encoder, this.layers[index], this.cachedCasters, casters,
        `Point light shadow face ${index + 1}`, timestampWrites);
    }
    if (reset) {
      this.cachedDistance = distance;
      this.cachedPosition = vec3.create(lightPosition[0], lightPosition[1], lightPosition[2]);
    }
  }
}
