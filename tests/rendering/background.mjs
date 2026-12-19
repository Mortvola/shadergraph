/* global GPUTextureUsage, GPUBufferUsage, GPUMapMode */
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
  const width = 160, height = 90;
  const pixels = [[7, 8], [80, 45], [128, 71]];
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
    for (const [mode, projection, yaw, brightness, lighting] of [
      ['output', 'Perspective', 0, 0.125, 0],
      ['output', 'Perspective', Math.PI / 2, 0.25, 2],
      ['scene', 'Perspective', -Math.PI / 2, 0.25, 0],
      ['scene', 'Orthographic', 0, 0.125, 1],
      ['scene', 'Orthographic', 0, 0, 1],
      ['scene', 'Perspective', 0, 3.4028234663852886e38, 1],
    ]) {
      renderer.viewMode = mode;
      lens.mode = projection;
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
    lens.mode = previous;
    renderer.viewMode = 'scene';
    live.reset();
    read.destroy();
    target.destroy();
  }
}
