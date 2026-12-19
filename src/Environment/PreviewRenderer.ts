import type { EnvironmentCube } from './EnvironmentCube';

export interface PreviewView {
  perspective: boolean;
  yaw: number;
  pitch: number;
  exposure: number;
}

// Preview-only display transform. Lighting and the source cube stay linear.
const shader = /* wgsl */`
@group(0) @binding(0) var environment: texture_cube<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var<uniform> settings: vec4f;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) xy: vec2f,
}

@vertex fn vertex(@builtin(vertex_index) i: u32) -> Vertex {
  let xy = vec2f(f32(i & 1u), f32(i >> 1u)) * 4.0 - 1.0;
  return Vertex(vec4f(xy, 0, 1), xy);
}

@fragment fn fragment(in: Vertex) -> @location(0) vec4f {
  let pi = 3.141592653589793;
  var angle = settings.x;
  var d: vec3f;
  if (settings.w > 0.0) {
    // Unit focal length gives a 90 degree horizontal field of view.
    let y = in.xy.y * settings.w;
    let c = cos(settings.y);
    let s = sin(settings.y);
    d = vec3f(in.xy.x, y * c + s, y * s - c);
  } else {
    angle += in.xy.x * pi;
    let latitude = in.xy.y * (pi * 0.5);
    d = vec3f(0, sin(latitude), -cos(latitude));
  }
  let c = cos(angle);
  let s = sin(angle);
  let ray = vec3f(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
  let hdr = textureSampleLevel(environment, linearSampler, ray, 0.0).rgb * settings.z;
  let mapped = hdr / (1.0 + hdr);
  let srgb = select(12.92 * mapped, 1.055 * pow(mapped, vec3f(1.0 / 2.4)) - 0.055, mapped > vec3f(0.0031308));
  return vec4f(srgb, 1);
}
`;

const pipelines = new WeakMap<GPUDevice, Promise<GPURenderPipeline>>();

function previewPipeline(device: GPUDevice, format: GPUTextureFormat) {
  let pending = pipelines.get(device);
  if (!pending) {
    const module = device.createShaderModule({ code: shader, label: 'Environment preview' });
    pending = device.createRenderPipelineAsync({
      label: 'Environment preview', layout: 'auto',
      vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
    });
    pipelines.set(device, pending);
    void pending.catch(() => pipelines.delete(device));
  }
  return pending;
}

export async function createPreviewRenderer(
  canvas: HTMLCanvasElement, device: GPUDevice, cube: EnvironmentCube, signal: AbortSignal,
) {
  const format = navigator.gpu.getPreferredCanvasFormat();
  const pipeline = await previewPipeline(device, format);
  signal.throwIfAborted();
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('WebGPU preview is unavailable.');
  context.configure({ device, format, colorSpace: 'srgb', alphaMode: 'opaque' });
  const uniform = device.createBuffer({
    label: 'Environment preview settings', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  signal.addEventListener('abort', () => {
    context.unconfigure();
    uniform.destroy();
  }, { once: true });
  const bindings = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: cube.view },
      { binding: 1, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
      { binding: 2, resource: { buffer: uniform } },
    ],
  });
  let lastView: PreviewView | undefined;
  return (view: PreviewView) => {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const scale = Math.min(devicePixelRatio, 2048 / bounds.width);
    const width = Math.max(1, Math.round(bounds.width * scale));
    const height = Math.max(1, Math.round(bounds.height * scale));
    // The initial ResizeObserver notification can follow a draw at the same size.
    // React replaces the view object on every navigation or exposure change.
    if (view === lastView && canvas.width === width && canvas.height === height) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    device.queue.writeBuffer(uniform, 0, new Float32Array([
      view.yaw, view.pitch, 2 ** view.exposure, view.perspective ? height / width : 0,
    ]));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      label: 'Environment preview',
      colorAttachments: [{
        view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store',
        clearValue: [0, 0, 0, 1],
      }],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindings);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    lastView = view;
  };
}
