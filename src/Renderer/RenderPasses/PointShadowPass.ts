import { mat4, vec3, type Vec3 } from 'wgpu-matrix';
import type Mesh from '../Drawables/Mesh';
import { gpu } from '../Gpu';
import { pointShadowFar, pointShadowNear } from '../PointShadowSettings';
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

export default class PointShadowPass {
  private readonly texture = createCubeDepth(512);
  readonly view = this.texture.createView({ dimension: 'cube' });

  private readonly layers: ReturnType<ShadowDepthPass['createLayer']>[];
  private readonly projection = mat4.perspective(Math.PI / 2, 1, pointShadowNear, pointShadowFar);

  constructor(private readonly depthPass: ShadowDepthPass) {
    this.layers = faces.map((_, index) => depthPass.createLayer(this.texture, index));
    // Cube face texture coordinates increase downwards, opposite to clip-space Y.
    this.projection[5] *= -1;
  }

  render(encoder: GPUCommandEncoder, casters: ReadonlyMap<Mesh, readonly ShadowInstanceRange[]>, lightPosition: Vec3) {
    const viewProjection = new Float32Array(16);
    this.layers.forEach((layer, index) => {
      const { direction, up } = faces[index];
      const view = mat4.lookAt(lightPosition, vec3.add(lightPosition, direction), up);
      mat4.multiply(this.projection, view, viewProjection);
      gpu.device.queue.writeBuffer(layer.matrixBuffer, 0, viewProjection);
      this.depthPass.renderLayer(encoder, layer, casters, `Point light shadow face ${index + 1}`);
    });
  }
}
