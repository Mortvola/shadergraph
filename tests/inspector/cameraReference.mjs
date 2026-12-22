/* global document, File, DataTransfer, Event, HTMLImageElement, getComputedStyle, performance */
import { check, settle, type } from './input.mjs';

const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent === text);
const overlay = host => host.querySelector('.canvas-wrapper img');

export async function photoFile(rotated = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 40;
  canvas.height = 30;
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'));
  if (!rotated) return new File([jpeg], 'room.jpg', { type: 'image/jpeg' });
  // EXIF orientation 6 rotates the stored 4:3 JPEG to portrait.
  const orientation = new Uint8Array([
    255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0,
  ]);
  return new File([jpeg.slice(0,2), orientation, jpeg.slice(2)], 'portrait.jpg', { type: 'image/jpeg' });
}

async function choose(host, file) {
  if (!host.querySelector('input[type=file]')) {
    button(host, 'Reference').click();
    await settle();
  }
  const input = host.querySelector('[aria-label="Reference photo"]');
  const data = new DataTransfer();
  data.items.add(file);
  input.files = data.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

export async function loadPhoto(host, file) {
  const previous = overlay(host);
  await choose(host, file);
  const start = performance.now();
  while (!overlay(host) || previous === overlay(host)) {
    check(performance.now() - start < 3000, 'Reference did not load · ' + host.textContent);
    await settle();
  }
  return overlay(host);
}

export function checkFrame(host) {
  const canvas = host.querySelector('canvas');
  const photo = overlay(host);
  const frame = photo.getBoundingClientRect();
  const target = canvas.getBoundingClientRect();
  const css = getComputedStyle(photo);
  check(['x','y','width','height'].every(k => frame[k] === target[k]) && target.width > 0
    && css.objectFit === 'contain' && css.objectPosition === '50% 50%' && css.pointerEvents === 'none',
    'Photo and fitted camera rectangles differ');
}

export async function checkReference(host, scene, compare) {
  const history = [scene.sceneUndo.length, scene.sceneRedo.length];
  const landscape = await loadPhoto(host, await photoFile());
  checkFrame(host);
  check(landscape.naturalWidth === 40 && landscape.parentElement.style.opacity === '0.5', 'Initial reference');
  const slider = () => host.querySelector('[aria-label="Reference opacity"]');
  type(slider(), '0');
  await settle();
  check(landscape.parentElement.style.opacity === '0', 'Transparent reference');
  type(slider(), '100');
  await settle();
  check(landscape.parentElement.style.opacity === '1', 'Opaque reference');
  await compare('Opaque photo overlay');
  host.querySelector('[aria-label="Hide reference"]').click();
  await settle();
  check(!overlay(host), 'Hide reference');
  host.querySelector('[aria-label="Show reference"]').click();
  await settle();
  check(overlay(host) === landscape, 'Showing the reference decoded it again');
  button(host, 'Reference').click();
  await settle();
  await choose(host, new File(['bad'], 'unsupported.heic', { type: 'image/heic' }));
  check(overlay(host) === landscape && host.textContent.includes('JPEG or PNG'), 'Failed replacement lost photo');
  const portrait = await loadPhoto(host, await photoFile(true));
  check(portrait.naturalWidth === 30 && portrait.naturalHeight === 40 && !landscape.hasAttribute('src'),
    'Orientation or replacement cleanup');
  checkFrame(host);
  const canvas = host.querySelector('canvas');
  const container = canvas.parentElement.parentElement;
  container.style.width = '140px';
  await settle();
  check(canvas.getBoundingClientRect().width === 140, 'Test viewport did not resize');
  checkFrame(host);
  container.style.width = '320px';
  await settle();
  const decode = HTMLImageElement.prototype.decode;
  let finish;
  try {
    HTMLImageElement.prototype.decode = () => new Promise(resolve => { finish = resolve; });
    await choose(host, await photoFile());
    button(host, 'Clear reference').click();
    await settle();
    finish();
    await settle();
    check(!overlay(host) && !portrait.hasAttribute('src'), 'Cleared reference returned after delayed decode');
  } finally {
    HTMLImageElement.prototype.decode = decode;
  }
  const photo = await loadPhoto(host, await photoFile());
  check(slider().value === '50', 'Clear retained opacity');
  button(host, 'Reference').click();
  await settle();
  check(scene.sceneUndo.length === history[0] && scene.sceneRedo.length === history[1], 'Photo changed history');
  return photo;
}
