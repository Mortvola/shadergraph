import type { EnvironmentBuild } from './EnvironmentMemory';
import type { EnvironmentRequest } from './EnvironmentManager';
import { createEnvironmentManager } from './EnvironmentSource';
import type { decodeRadiance } from './Radiance';

export interface EnvironmentCube {
  readonly view: GPUTextureView;
  readonly resolution: number;
}

const convert = /* wgsl */`
@group(0) @binding(0) var panorama: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var faces: texture_storage_2d_array<rgba16float, write>;

// WebGPU cube layer order. Face coordinates increase right and down.
fn direction(face: u32, p: vec2f) -> vec3f {
  switch face {
    case 0u: { return vec3f( 1, -p.y, -p.x); }
    case 1u: { return vec3f(-1, -p.y,  p.x); }
    case 2u: { return vec3f( p.x,  1,  p.y); }
    case 3u: { return vec3f( p.x, -1, -p.y); }
    case 4u: { return vec3f( p.x, -p.y,  1); }
    default: { return vec3f(-p.x, -p.y, -1); }
  }
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(faces);
  if (any(id.xy >= size)) { return; }
  let p = (vec2f(id.xy) + 0.5) * 2.0 / vec2f(size) - 1.0;
  let d = direction(id.z, p);
  let horizontal = length(d.xz);
  // Odd face sizes have a texel exactly at each pole. Longitude is undefined there.
  var longitude = 0.0;
  if (horizontal > 0.0) { longitude = atan2(d.x, -d.z); }
  let pi = 3.141592653589793;
  let uv = vec2f(0.5 + longitude / (2.0 * pi), atan2(horizontal, d.y) / pi);
  textureStore(faces, id.xy, id.z, textureSampleLevel(panorama, linearSampler, uv, 0.0));
}
`;

const pipelines = new WeakMap<GPUDevice, Promise<GPUComputePipeline>>();

function conversionPipeline(device: GPUDevice) {
  let pending = pipelines.get(device);
  if (!pending) {
    const label = 'HDR panorama to cubemap';
    pending = device.createComputePipelineAsync({
      label, layout: 'auto',
      compute: { module: device.createShaderModule({ label, code: convert }), entryPoint: 'main' },
    });
    pipelines.set(device, pending);
    void pending.catch(() => pipelines.delete(device));
  }
  return pending;
}

async function prepareCube(
  { resolution }: EnvironmentRequest, build: EnvironmentBuild, source: ReturnType<typeof decodeRadiance>,
): Promise<EnvironmentCube> {
  const { device, signal } = build;
  const { width, height, pixels } = source;
  const pipeline = await conversionPipeline(device);
  signal.throwIfAborted();

  // Keep the error scopes local to synchronous encoding, including failed allocations.
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  let view: GPUTextureView;
  let errors: (GPUError | null)[];
  try {
    const cube = build.allocate(resolution * resolution * 6 * 8, 'resident', () => device.createTexture({
      label: 'Environment radiance',
      size: [resolution, resolution, 6],
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    }));
    const panorama = build.allocate(pixels.byteLength, 'temporary', () => device.createTexture({
      label: 'Environment panorama',
      size: [width, height],
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }));
    device.queue.writeTexture({ texture: panorama }, pixels, { bytesPerRow: width * 8 }, [width, height]);
    const sampler = device.createSampler({
      addressModeU: 'repeat', addressModeV: 'clamp-to-edge', minFilter: 'linear', magFilter: 'linear',
    });
    const bindings = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: panorama.createView() },
        { binding: 1, resource: sampler },
        { binding: 2, resource: cube.createView({ dimension: '2d-array' }) },
      ],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass({ label: 'Convert environment' });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindings);
    pass.dispatchWorkgroups(Math.ceil(resolution / 8), Math.ceil(resolution / 8), 6);
    pass.end();
    device.queue.submit([encoder.finish()]);
    view = cube.createView({ dimension: 'cube' });
  } finally {
    errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
  }
  const failure = errors.find(error => error);
  if (failure) throw new Error('Environment conversion failed. ' + failure.message);
  return { view, resolution };
}

const manager = createEnvironmentManager(prepareCube);

// Scene and preview consumers share this manager. No work is scheduled until acquisition.
export const environmentCubes = {
  get usage() { return manager.usage; },
  acquire(
    asset: { id: number; revision: number; width: number }, changed: () => void,
    resolution = Math.ceil(asset.width / 4),
  ) {
    if (!Number.isInteger(resolution) || resolution < 1 || resolution > 512) {
      throw new Error('Environment face resolution must be between 1 and 512.');
    }
    return manager.acquire({ id: asset.id, revision: asset.revision, resolution, filterVersion: 1 }, changed);
  },
};
