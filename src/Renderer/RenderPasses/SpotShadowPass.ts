import { mat4, vec3 } from 'wgpu-matrix';
import type { Vec4 } from 'wgpu-matrix';
import { gpu } from '../Gpu';
import { degToRad } from '../Math';
import ShadowCasterCache, { type ShadowCasters } from './ShadowCasterCache';
import type ShadowDepthPass from './ShadowDepthPass';

export type SpotShadowBindings = { view: GPUTextureView; matrixBuffer: GPUBuffer };

export type SpotShadowLight = {
  name: string | undefined;
  position: Vec4;
  directionToLight: Vec4;
  range: number;
  outerAngle: number;
};

function createDepth(size: number) {
  return gpu.device.createTexture({
    label: 'Spot light shadow map',
    size: [size, size],
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
}

let disabledBindings: SpotShadowBindings | undefined;
gpu.onDeviceInvalidated(() => { disabledBindings = undefined; });

export function getDisabledSpotShadowBindings() {
  return disabledBindings ??= {
    view: createDepth(1).createView(),
    matrixBuffer: gpu.device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM }),
  };
}

export default class SpotShadowPass {
  readonly bindings: SpotShadowBindings;
  private readonly layer: ReturnType<ShadowDepthPass['createLayer']>;
  private readonly casters = new ShadowCasterCache();
  private cachedProjection?: Float32Array;

  constructor(private readonly depthPass: ShadowDepthPass) {
    this.layer = depthPass.createLayer(createDepth(1024), 0);
    this.bindings = this.layer;
  }

  invalidate() {
    this.cachedProjection = undefined;
    this.casters.clear();
  }

  render(
    encoder: GPUCommandEncoder,
    casters: ShadowCasters,
    light: SpotShadowLight,
    recordTiming?: () => GPURenderPassTimestampWrites,
  ) {
    const { position, directionToLight, range, outerAngle } = light;
    const forward = vec3.normalize(vec3.negate(directionToLight));
    const key = new Float32Array([
      position[0], position[1], position[2], forward[0], forward[1], forward[2], range, outerAngle,
    ]);
    if (this.cachedProjection && key.every((value, index) => value === this.cachedProjection?.[index])
      && this.casters.matches(casters)) return;

    const up = Math.abs(forward[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    // Build the view at the origin first so a large world position cannot round away the direction.
    const view = mat4.lookAt([0, 0, 0], forward, up);
    mat4.translate(view, vec3.negate(position), view);
    const projection = mat4.perspective(degToRad(outerAngle), 1, Math.min(0.05, range * 0.01), range);
    const viewProjection = mat4.multiply(projection, view, new Float32Array(16));
    gpu.device.queue.writeBuffer(this.layer.matrixBuffer, 0, viewProjection);
    this.depthPass.renderLayer(encoder, this.layer, casters, 'Spot light shadow', recordTiming?.());
    this.cachedProjection = key;
    this.casters.remember(casters);
  }
}
