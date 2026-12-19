import type { Mat4, Vec3 } from 'wgpu-matrix';
import { shadowCascadeCount } from '../DirectionalShadowCascades';
import type Mesh from '../Drawables/Mesh';
import type { ShadowInstanceRange } from './DeferredRenderPass';
import { gpu } from '../Gpu';
import type ShadowDepthPass from './ShadowDepthPass';
import ShadowCascadeFitter, { shadowMatrixBytes, shadowUniformBytes } from './ShadowCascadeFitter';

const resolution = 1024;
export type ShadowBindings = {
  buffer: GPUBuffer;
  view: GPUTextureView;
  sampler: GPUSampler;
};

function createResources(size: number) {
  const texture = gpu.device.createTexture({
    label: 'Directional shadow cascades',
    size: { width: size, height: size, depthOrArrayLayers: shadowCascadeCount },
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const buffer = gpu.device.createBuffer({
    label: 'Directional shadow sampling uniforms',
    size: shadowUniformBytes,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const sampler = gpu.device.createSampler({
    compare: 'less-equal',
    minFilter: 'linear',
    magFilter: 'linear',
  });
  return {
    texture,
    bindings: { buffer, sampler, view: texture.createView({ dimension: '2d-array' }) },
  };
}

let disabledBindings: ShadowBindings | undefined;
gpu.onDeviceInvalidated(() => { disabledBindings = undefined; });

export function getDisabledShadowBindings(): ShadowBindings {
  // Zero-initialized split distances disable sampling for preview renderers.
  return disabledBindings ??= createResources(1).bindings;
}

export default class DirectionalShadowPass {
  readonly bindings: ShadowBindings;

  private readonly layers: ReturnType<ShadowDepthPass['createLayer']>[];
  private readonly fitter = new ShadowCascadeFitter();

  constructor(private readonly depthPass: ShadowDepthPass) {
    const { texture, bindings } = createResources(resolution);
    this.bindings = bindings;
    this.layers = Array.from({ length: shadowCascadeCount }, (_, index) => depthPass.createLayer(texture, index));
  }

  render(
    encoder: GPUCommandEncoder,
    casters: ReadonlyMap<Mesh, readonly ShadowInstanceRange[]>,
    projection: Mat4,
    cameraToWorld: Mat4,
    directionToLight: Vec3,
    near: number,
    far: number,
    receivers?: { view: GPUTextureView; width: number; height: number },
  ) {
    if (far <= near || Math.hypot(directionToLight[0], directionToLight[1], directionToLight[2]) < 1e-6) {
      encoder.clearBuffer(this.bindings.buffer);
      return;
    }

    this.fitter.fit(encoder, projection, cameraToWorld, directionToLight, near, far, resolution, receivers);
    encoder.copyBufferToBuffer(this.fitter.output, 0, this.bindings.buffer, 0, shadowUniformBytes);
    this.layers.forEach((layer, cascade) => {
      const offset = cascade * shadowMatrixBytes;
      encoder.copyBufferToBuffer(this.fitter.output, offset, layer.matrixBuffer, 0, shadowMatrixBytes);
      this.depthPass.renderLayer(encoder, layer, casters, `Directional shadow cascade ${cascade + 1}`);
    });
  }
}
