/* global document, GPUCommandEncoder, performance */
import Renderer from '../../src/Renderer/Renderer';
import createPreviewPlane from '../../src/ShaderEditor/createPreviewPlane';
import { check } from './input.mjs';

// Read the GPU canvas directly, independently of the editor's DOM overlay.
export async function capture(renderer) {
  const canvas = renderer.context.canvas;
  const image = document.createElement('canvas');
  image.width = canvas.width;
  image.height = canvas.height;
  const context = image.getContext('2d');
  const begin = GPUCommandEncoder.prototype.beginRenderPass;
  let passes = 0;
  GPUCommandEncoder.prototype.beginRenderPass = function (...args) {
    passes++;
    return begin.apply(this, args);
  };
  try {
    renderer.scene.updateTransforms();
    await renderer.drawScene(performance.now());
    context.drawImage(canvas, 0, 0);
    check(passes > 0, 'No GPU render passes recorded');
    return { passes, pixels: context.getImageData(0, 0, image.width, image.height).data };
  } finally {
    GPUCommandEncoder.prototype.beginRenderPass = begin;
  }
}

export async function captureCameraOutput(renderer) {
  const preview = await Renderer.create(false);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  preview.camera.rotateX = 0;
  preview.camera.offset = 1.4;
  preview.previewCheckerboard = true;
  preview.setCanvas(canvas);
  const plane = await createPreviewPlane();
  preview.addSceneNode(plane);
  const before = await capture(renderer);
  const shader = await capture(preview);
  async function compare(target, baseline, label) {
    const { passes, pixels } = await capture(target);
    check(passes === baseline.passes, label + ' pass count changed');
    check(pixels.length === baseline.pixels.length && pixels.every((v, i) => v === baseline.pixels[i]),
      label + ' pixels changed');
  }
  return async () => {
    await compare(renderer, before, 'Scene canvas');
    await compare(preview, shader, 'Preview plane');
    preview.removeSceneNode(plane);
  };
}
