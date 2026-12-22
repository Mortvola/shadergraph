/* global document, fetch, createImageBitmap, performance */
import { check, settle, type } from './input.mjs';

export async function checkComparison(host, renderer, first, draw) {
  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent === text);
  const click = async text => {
    check(button(text) && !button(text).disabled, 'Missing ' + text);
    button(text).click();
    await settle();
  };
  const dialog = () => document.querySelector('[role=dialog]');
  const link = name => dialog().querySelector('[download="' + name + '"]')?.href;
  const report = async () => (await fetch(link('Comparison.json'))).json();
  const take = async label => {
    await click(label);
    const start = performance.now();
    while (button('Cancel capture')) {
      check(performance.now() - start < 5000, 'Timed out during ' + label);
      await draw();
    }
    check(link('Comparison.json'), 'Missing capture · ' + dialog().textContent);
  };
  check(host.querySelector('.canvas-wrapper img').parentElement.style.opacity === '1', 'Expected opaque reference');
  await click('Compare');
  await take('Capture Before');
  const png = await (await fetch(link('Before.png'))).blob();
  const image = await createImageBitmap(png);
  const canvas = host.querySelector('canvas');
  check(image.width === canvas.width && image.height === canvas.height, 'PNG size differs from Output');
  const copy = document.createElement('canvas');
  copy.width = image.width;
  copy.height = image.height;
  const ctx = copy.getContext('2d');
  ctx.drawImage(image, 0, 0);
  image.close();
  const pixels = ctx.getImageData(0, 0, copy.width, copy.height).data;
  check(pixels.some((v, i) => v !== pixels[i % 4]), 'Opaque black photo leaked into Output');
  await take('Capture After');
  const after = new Uint8Array(await (await fetch(link('After.png'))).arrayBuffer());
  check(after.length === png.size && new Uint8Array(await png.arrayBuffer()).every((v, i) => v === after[i]),
    'Unchanged Output produced different PNGs');
  const pair = await report();
  check(!pair.differences.changes.length && !JSON.stringify(pair).includes('room.jpg'), 'Incorrect report');
  const divider = dialog().querySelector('[aria-label="Comparison divider"]');
  type(divider, '25');
  await settle();
  check(dialog().querySelector('[alt=Before]').style.clipPath.includes('75%'), 'Divider did not move');
  await click('After');
  check(!divider.isConnected, 'A/B toggle failed');
  dialog().querySelector('[aria-label=Close]').click();
  await settle();
  check(first.scene.lightingPreview.start('evening'), 'Lighting preview unavailable');
  await click('Compare');
  await take('Recapture After');
  const changed = await report();
  check(!changed.differences.mismatches.length && changed.After.preset.name === 'Evening'
    && changed.differences.changes.includes('lights') && changed.differences.changes.includes('preset')
    && !changed.Before.preset, 'Preset change broke match or changed frozen lighting');
  first.scene.lightingPreview.exit();
  const old = link('Before.png');
  const size = dialog().querySelector('input[type=number]');
  const originalWidth = canvas.width;
  type(size, '-1');
  await settle();
  await click('Recapture Before');
  check(link('Before.png') === old && dialog().querySelector('[role=alert]'), 'Failed replacement lost Before');
  type(size, '113');
  await settle();
  await click('Recapture Before');
  check(canvas.width === 113, 'Requested resolution was not used');
  await click('Cancel capture');
  check(link('Before.png') === old && !renderer.frameListeners.size, 'Cancellation lost capture or leaked listener');
  check(canvas.width === originalWidth, 'Cancel retained custom resolution');
  await take('Recapture After');
  const resized = await report();
  check(resized.After.width === 113 && resized.After.height === 113 && resized.differences.mismatches.includes('width')
    && canvas.width === originalWidth, 'Custom size did not render, mismatch or restore');
  const custom = await createImageBitmap(await (await fetch(link('After.png'))).blob());
  check(custom.width === 113 && custom.height === 113, 'Custom PNG resolution');
  custom.close();
  type(size, '');
  await settle();
  const [x, y, z] = first.transformRuntime.position;
  first.transformRuntime.setPosition(x + 1, y, z);
  await take('Recapture After');
  check(dialog().textContent.includes('Unmatched') && (await report()).differences.mismatches.includes('pose'),
    'Moved camera matched');
  first.transformRuntime.setPosition(x, y, z);
  const camera = first.cameraRuntime;
  const { colorPipeline, exposureMode } = camera;
  camera.colorPipeline = 'Linear HDR';
  camera.exposureMode = 'Automatic';
  await take('Recapture After');
  const automatic = (await report()).After;
  check(automatic.exposure === 'Automatic' && Number.isFinite(automatic.actualEV), 'Meter reading unavailable');
  camera.colorPipeline = colorPipeline;
  camera.exposureMode = exposureMode;
  await click('Clear captures');
  check(!link('Before.png') && !renderer.frameListeners.size, 'Clear retained capture');
  dialog().querySelector('[aria-label=Close]').click();
  await settle();
}
