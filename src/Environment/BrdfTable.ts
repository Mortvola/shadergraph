import { gpu } from '../Renderer/Gpu';
import { environmentMemory } from './EnvironmentManager';
import { brdfSize } from './EnvironmentMemory';

const label = 'Environment BRDF';
const code = /* wgsl */`
override steps: u32 = 32u;

@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0, 1);
}

@fragment fn fragment(@builtin(position) pixel: vec4f) -> @location(0) vec2f {
  let pi = 3.14159265359;
  let v = pixel.x / ${brdfSize}.0;
  let r = pixel.y / ${brdfSize}.0;
  let a = max(r * r, 0.0025);
  let a2 = a * a;
  let vx = sqrt(1.0 - v * v);
  let gv = sqrt(a2 + (1.0 - a2) * v * v);
  var sum = vec2f(0);
  var total = 0.0;
  for (var i = 0u; i < steps; i++) {
    // GGX CDF = sin²(t), tan(thetaH) = alpha tan(t). Concentrate
    // quadrature points in the tail and include the change of variables.
    let s = (f32(i) + 0.5) / f32(steps);
    let t = (1.0 - s * s) * (pi * 0.5);
    let weight = s * sin(2.0 * t);
    let h = normalize(vec2f(a * sin(t), cos(t)));
    total += weight;
    // The two azimuthal halves give identical integrals.
    for (var j = 0u; j < steps; j++) {
      let phi = (f32(j) + 0.5) * pi / f32(steps);
      let vh = v * h.y + vx * h.x * cos(phi);
      let l = 2.0 * vh * h.y - v;
      if (l <= 0.0) { continue; }
      let gl = sqrt(a2 + (1.0 - a2) * l * l);
      // Height-correlated Smith G * V.H / (N.V * N.H), cancelling N.V.
      let w = 2.0 * l * vh / (h.y * (l * gv + v * gl));
      let f = 1.0 - saturate(vh);
      let q = f * f * f * f * f;
      sum += vec2f(1.0 - q, q) * (w * weight);
    }
  }
  return sum / (total * f32(steps));
}
`;

export function brdfPipeline(device: GPUDevice, steps = 32) {
  const module = device.createShaderModule({ label, code });
  return device.createRenderPipelineAsync({
    label, layout: 'auto',
    vertex: { module, entryPoint: 'vertex' },
    fragment: { module, entryPoint: 'fragment', constants: { steps }, targets: [{ format: 'rg16float' }] },
  });
}

export function drawBrdf(encoder: GPUCommandEncoder, pipeline: GPURenderPipeline, view: GPUTextureView) {
  const pass = encoder.beginRenderPass({
    label, colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
  });
  pass.setPipeline(pipeline);
  pass.draw(3);
  pass.end();
}

type Entry = { promise: Promise<GPUTextureView>; release?: () => void };
const tables = new WeakMap<GPUDevice, Entry>();

gpu.onDeviceInvalidated(device => {
  const entry = tables.get(device);
  tables.delete(device);
  entry?.release?.();
});

async function prepare(device: GPUDevice, entry: Entry) {
  const pipeline = await brdfPipeline(device);
  if (tables.get(device) !== entry) throw new Error('BRDF device replaced.');
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  let view: GPUTextureView;
  let errors: (GPUError | null)[];
  try {
    const allocation = environmentMemory(device).allocateBrdf(device, () => device.createTexture({
      label, size: [brdfSize, brdfSize], format: 'rg16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    }));
    entry.release = allocation.release;
    view = allocation.texture.createView();
    const encoder = device.createCommandEncoder();
    drawBrdf(encoder, pipeline, view);
    device.queue.submit([encoder.finish()]);
  } finally {
    errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
  }
  const failure = errors.find(error => error);
  if (failure) throw new Error('BRDF generation failed. ' + failure.message);
  if (tables.get(device) !== entry) throw new Error('BRDF device replaced.');
  return view;
}

// The table is independent of asset, scene, camera and material.
export function brdfTable() {
  const device = gpu.device;
  let entry = tables.get(device);
  if (!entry) {
    const next: Entry = { promise: Promise.resolve().then(() => prepare(device, next)) };
    entry = next;
    tables.set(device, entry);
    void entry.promise.catch(() => {
      if (tables.get(device) === next) tables.delete(device);
      next.release?.();
    });
  }
  return entry.promise;
}
