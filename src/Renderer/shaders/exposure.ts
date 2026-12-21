import { finiteColor } from './functions/color';

// One workgroup reduces a fixed 64 x 64 grid. No intermediate image or
// cross-workgroup synchronization. A negative delta initializes a new shot.
export const exposureShader = /*wgsl*/`
${finiteColor}
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var<uniform> delta: f32;
@group(0) @binding(2) var<storage, read_write> history: vec2f; // gain, stops
var<workgroup> partial: array<vec2f, 256>;

@compute @workgroup_size(256)
fn meter(@builtin(local_invocation_index) lane: u32) {
  let size = textureDimensions(scene);
  var sum = vec2f(0);
  for (var i = lane; i < 4096u; i += 256u) {
    let cell = vec2u(i % 64u, i / 64u);
    let pixel = (cell * 2u + 1u) * size / 128u;
    let rgb = finiteColor(textureLoad(scene, pixel, 0).rgb);
    let y = dot(rgb, vec3f(0.2126, 0.7152, 0.0722));
    if (y > 0.0) {
      sum += vec2f(log2(clamp(y, 1.0 / 1024.0, 64.0)), 1.0);
    }
  }
  partial[lane] = sum;
  for (var stride = 128u; stride > 0u; stride >>= 1u) {
    workgroupBarrier();
    if (lane < stride) { partial[lane] += partial[lane + stride]; }
  }
  if (lane == 0u) {
    let total = partial[0];
    if (total.y == 0.0) {
      if (delta < 0.0) { history = vec2f(1, 0); }
      return;
    }
    let goal = clamp(log2(0.18) - total.x / total.y, -6.0, 6.0);
    var stops = history.y;
    if (delta < 0.0) {
      stops = goal;
    } else {
      let halfLife = select(1.0, 0.25, goal < stops);
      stops += (goal - stops) * (1.0 - exp2(-delta / halfLife));
    }
    history = vec2f(exp2(stops), stops);
  }
}
`;
