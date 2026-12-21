import { cameraFrame } from './common';
import { displayP3, finiteColor } from './functions/color';
import { fullscreen } from './vertex/fullscreen';

export const bloomShader = (linearHDR: boolean) => /*wgsl*/`
${fullscreen}
${linearHDR ? /*wgsl*/`
${displayP3}
${finiteColor}
${cameraFrame}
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
  ${linearHDR ? 'color = exposedDisplayP3(finiteColor(color), camera.exposureGain);' : ''}
  return vec4f(color, 1.0);
}
`
