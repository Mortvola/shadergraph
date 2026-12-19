/* global GPUTextureUsage, GPUBufferUsage, GPUMapMode */
import { mat4 } from 'wgpu-matrix';
import { close, withDiffusePass } from './diffuse-pass.mjs';
import { display } from './diffuse-reference.mjs';
import { check } from '../inspector/input.mjs';
import { backgroundColor, backgroundDirection } from './background-reference.mjs';
import { sampleCube } from './sample-cube.mjs';

// Capture the empty scene just after combine, before unlit guides or bloom.
// Compare the real projection and yaw against independent CPU unprojection
// and a compute read of the unfiltered cube, including off-axis pixels.
export async function verifyBackground(renderer, device, draw) {
  const live = renderer.environment;
  const combine = renderer.combinePass;
  const render = combine.render;
  const group = combine.environment.group;
  const lens = renderer.view.lens;
  const previous = lens.mode;
  const camera = renderer.playback.outputCameraRuntime;
  const { projection: originalProjection, fieldOfView } = camera;
  const { width, height } = renderer.context.canvas;
  const pixels = [[7, 8], [width >> 1, height >> 1], [width - 12, height - 15]];
  const target = device.createTexture({ size: [width, height], format: 'rgba16float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const output = target.createView();
  const read = device.createBuffer({
    size: 8 * pixels.length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    combine.render = function(_view, encoder, ...args) {
      render.call(this, output, encoder, ...args);
      for (const [i, origin] of pixels.entries()) {
        encoder.copyTextureToBuffer({ texture: target, origin }, { buffer: read, offset: i * 8 }, [1, 1]);
      }
    };
    for (const [mode, projection, yaw, brightness, lighting, fov = fieldOfView] of [
      ['output', 'Perspective', 0, 0.125, 0],
      ['output', 'Perspective', Math.PI / 2, 0.25, 2],
      ['output', 'Perspective', 2 * Math.PI, 0.125, 0, 94],
      ['output', 'Orthographic', -Math.PI / 2, 0.125, 0],
      ['scene', 'Perspective', -Math.PI / 2, 0.25, 0],
      ['scene', 'Orthographic', 0, 0.125, 1],
      ['scene', 'Orthographic', 0, 0, 1],
      ['scene', 'Perspective', 0, 3.4028234663852886e38, 1],
    ]) {
      renderer.viewMode = mode;
      if (mode === 'output') camera.setLens({ projection, fieldOfView: fov });
      else lens.mode = projection;
      live.intensity = lighting;
      live.rotation = yaw;
      live.backgroundIntensity = brightness;
      await draw();
      await read.mapAsync(GPUMapMode.READ);
      const rgba = [...new Float16Array(read.getMappedRange())];
      read.unmap();
      const view = mode === 'scene' ? renderer.view : renderer.sceneView;
      check(view.lens.mode === projection && combine.environment.group === group, 'Background changed binding or lens');
      const rays = pixels.map(([x, y]) => backgroundDirection(
        (x + 0.5) / width, (y + 0.5) / height, view.lens.matrix, view.cameraToWorld, yaw));
      const colors = await sampleCube(live.binding.cube.view, rays);
      for (const [i, ray] of rays.entries()) {
        const expected = backgroundColor({ mode: live.backgroundMode, intensity: brightness,
          sample: () => colors[i].slice(0, 3) }, ray);
        const actual = rgba.slice(i * 4, i * 4 + 4);
        check(actual[3] === 1 && expected.every((v, c) => Math.abs(actual[c] - v) < 0.003),
          mode + ' ' + projection + ' background at ' + pixels[i] + ' expected ' + expected + ' got ' + actual);
      }
    }
  } finally {
    combine.render = render;
    camera.setLens({ projection: originalProjection, fieldOfView });
    lens.mode = previous;
    renderer.viewMode = 'scene';
    live.reset();
    read.destroy();
    target.destroy();
  }
}

// Point a single pixel down an exact direction. The reference reads the
// original cube through a separate compute pipeline, independent of combine.
export async function verifyDirections(live) {
  const quarter = Math.PI / 2;
  const poses = [0, quarter, -quarter, Math.PI].map(a => mat4.rotationY(a));
  poses.push(mat4.rotationX(quarter), mat4.rotationX(-quarter));
  // A face texel center, then both sides of a cube edge and the panorama seam.
  const texel = 1 / live.binding.cube.resolution;
  const center = mat4.identity();
  center.set([texel, -texel, 1], 8);
  poses.push(center);
  for (const angle of [quarter / 2, Math.PI]) {
    for (const offset of [-0.001, 0, 0.001]) poses.push(mat4.rotationY(angle + offset));
  }
  const rays = poses.map(m => [-m[8], -m[9], -m[10]]);
  const sampled = await sampleCube(live.binding.cube.view, rays);
  live.rotation = 0;
  live.backgroundIntensity = 0.125;
  live.flush();
  await withDiffusePass(async pixel => {
    for (const [i, pose] of poses.entries()) {
      const actual = await pixel(live.binding, { empty: true, pose });
      const expected = display(sampled[i].slice(0, 3).map(c => c * 0.125));
      check(expected.every((v, c) => Math.abs(actual[c] - v) < 0.003),
        'Background direction ' + rays[i] + ' expected ' + expected + ' got ' + actual);
    }
  });
}

// Reuse this probe while the runtime swaps assets, loses the device or retries.
export async function backgroundPixel(live) {
  live.backgroundIntensity = 0.125;
  live.rotation = 0;
  live.flush();
  let result;
  await withDiffusePass(async pixel => {
    result = await pixel(live.binding, { empty: true });
    if (!live.binding) close(result, [0, 0, 0], 'Unavailable environment leaked background');
  });
  return result;
}
