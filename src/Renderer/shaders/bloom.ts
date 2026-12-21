import type { CameraSettings } from '../CameraRuntime';
import { cameraFrame } from './common';
import { displayP3, finiteColor } from './functions/color';
import { fullscreen } from './vertex/fullscreen';

// Apply a shifted Reinhard curve to the peak, retaining signed RGB ratios.
// Above 0.5, 0.5 + 0.5 * (2x - 1) / (1 + (2x - 1)) simplifies to 1 - 0.25/x.
const shoulder = /*wgsl*/`
fn reinhardShoulder(rgb: vec3f) -> vec3f {
  let peak = max(rgb.r, max(rgb.g, rgb.b));
  if (peak <= 0.5) { return rgb; }
  return rgb * ((1.0 - 0.25 / peak) / peak);
}
`;

type Mode = 'Legacy' | CameraSettings['toneMapping'];

function present(mode: Mode, balance: boolean) {
  if (mode === 'Legacy') return '';
  // Preserve R4.2 rounding when the whole color transform is neutral.
  if (!balance && mode === 'None') return 'color = exposedDisplayP3(finiteColor(color), camera.exposureGain);';
  let rgb = 'finiteColor(color) * camera.exposureGain';
  if (balance) rgb = `whiteBalance * (${rgb})`;
  if (mode === 'Reinhard Shoulder') rgb = `reinhardShoulder(${rgb})`;
  return `color = displayP3(${rgb});`;
}

export const bloomShader = (mode: Mode, balance = false) => /*wgsl*/`
${fullscreen}
${mode !== 'Legacy' ? /*wgsl*/`
${displayP3}
${finiteColor}
${cameraFrame}
${mode === 'Reinhard Shoulder' ? shoulder : ''}
${balance ? '@group(3) @binding(0) var<uniform> whiteBalance: mat3x3f;' : ''}
@group(2) @binding(3) var<uniform> camera: CameraFrame;
` : ''}

@group(0) @binding(0) var ourSampler: sampler;
@group(0) @binding(1) var screenTexture: texture_2d<f32>;

@group(1) @binding(0) var bloomSampler: sampler;
@group(1) @binding(1) var bloomTexture: texture_2d<f32>;

override applyBloom: bool = true;

@fragment
fn fs(vertexOut: VertexOut) -> @location(0) vec4f
{
  var color = textureSample(screenTexture, ourSampler, vertexOut.texcoord).rgb;
  if (applyBloom) {
    color += textureSample(bloomTexture, bloomSampler, vertexOut.texcoord).rgb;
  }
  ${present(mode, balance)}
  return vec4f(color, 1.0);
}
`
