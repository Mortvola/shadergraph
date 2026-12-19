import { mat4, vec3, type Vec3 } from 'wgpu-matrix';
import { gpu } from '../Gpu';
import { pointShadowNear, pointShadowResolution } from '../PointShadowSettings';
import ShadowCasterCache, { type ShadowCasters } from './ShadowCasterCache';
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
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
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
  }

  render(
    encoder: GPUCommandEncoder,
    casters: ShadowCasters,
    lightPosition: Vec3,
    distance: number,
    recordTiming?: () => { first: GPURenderPassTimestampWrites; last: GPURenderPassTimestampWrites },
  ) {
    const cached = this.cachedPosition;
    if (cached && cached[0] === lightPosition[0] && cached[1] === lightPosition[1] && cached[2] === lightPosition[2]
      && this.cachedDistance === distance && this.cachedCasters.matches(casters)) {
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
    this.cachedDistance = distance;
    this.cachedPosition = vec3.create(lightPosition[0], lightPosition[1], lightPosition[2]);
    this.cachedCasters.remember(casters);
  }
}
