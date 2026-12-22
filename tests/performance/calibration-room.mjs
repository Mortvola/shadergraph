/* global window, document, createImageBitmap, crypto, fetch */
import { check } from '../inspector/input.mjs';
import { captureFrame } from './capture-frame.mjs';
import { scenePixels } from './camera-review.mjs';
import { regions, sampleRegions } from './calibration-metrics.mjs';
import './indirect-review.mjs';

export async function displayPixels(blob, photo) {
  const bitmap = await createImageBitmap(blob,{ imageOrientation: 'from-image' });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1400;
    canvas.height = 1050;
    const ctx = canvas.getContext('2d',{ colorSpace: 'display-p3' });
    check(bitmap.width === (photo ? 4032 : 1400) && bitmap.height === (photo ? 3024 : 1050),'Framing changed');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap,0,0,1400,1050);
    const pixels = ctx.getImageData(0,0,1400,1050,{ colorSpace: 'display-p3' });
    check(pixels.colorSpace === 'display-p3','Display P3 unavailable');
    return pixels.data;
  } finally {
    bitmap.close();
  }
}

window.calibrationRoom = async original => {
  const frames = [], photos = {};
  if (original) for (const { photo, patches } of regions) {
    const file = await (await fetch('/api/review/'+photo)).blob();
    photos[photo] = sampleRegions(await displayPixels(file,true),null,patches);
  }
  const { images } = await window.indirectReview(false,false,async (room,i,mode) => {
    async function read() {
      const { metadata, image } = await captureFrame(room);
      const linear = await scenePixels(room);
      const display = await displayPixels(image,false);
      const hash = await crypto.subtle.digest('SHA-256',await image.arrayBuffer());
      return { metadata, png: new Uint8Array(hash).toHex(), patches: sampleRegions(display,linear,regions[i].patches) };
    }
    const first = await read();
    check(JSON.stringify(first) === JSON.stringify(await read()),'Repeated capture changed '+mode+' '+i);
    frames.push({ i, mode, ...first });
  },{ original, timing: false });
  return { frames, photos, images };
};
