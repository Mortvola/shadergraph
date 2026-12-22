/* global window, crypto, document, Response */
import { WhiteBalance } from '../../src/Renderer/WhiteBalance';
import { temperatureRGB } from '../../src/Renderer/Photometry';
import { check } from '../inspector/input.mjs';
import { regions, measure, round } from './calibration-metrics.mjs';
import { names } from './room-fixture.mjs';
import { displayPixels } from './calibration-room.mjs';
import { captureFrame } from './capture-frame.mjs';
import { scenePixels } from './camera-review.mjs';
import './calibration-chart.mjs';

// Invert the primary change on each signed pixel before undoing the transfer.
// Half-float storage limits precision, particularly near zero.
function encoded(v) {
  return v <= 0.0031308 ? 12.92*v : 1.055*v**(1/2.4)-0.055;
}

function trace(display,scene,albedo,rect,matrix) {
  const [x,y,w,h] = rect;
  const sums = { input: [0,0,0], lit: [0,0,0], decoded: [0,0,0], balanced: [0,0,0], shoulder: [0,0,0] };
  let negative = 0;
  for (let j=y; j<y+h; j++) for (let i=x; i<x+w; i++) {
    const p = 4*(j*1400+i);
    const r = scene[p], g = scene[p+1], b = scene[p+2];
    if (b < 0) negative++;
    const p3 = [0.822462*r+0.177538*g,0.033194*r+0.966806*g,0.017083*r+0.072397*g+0.910520*b];
    const wb = p3.map((_,c) => matrix[c]*r+matrix[4+c]*g+matrix[8+c]*b);
    const peak = Math.max(...wb);
    for (let c=0; c<3; c++) {
      sums.input[c] += albedo[p+c];
      sums.lit[c] += encoded(p3[c]);
      sums.decoded[c] += p3[c];
      sums.balanced[c] += wb[c];
      sums.shoulder[c] += wb[c]*(peak > 0.5 ? (1-0.25/peak)/peak : 1);
    }
  }
  for (const rgb of Object.values(sums)) for (let c=0; c<3; c++) rgb[c] = round(rgb[c]/(w*h));
  const { scene: linear, p3 } = measure(display,scene,1400,rect);
  return { ...sums, linear, negative: round(negative/(w*h)), p3 };
}

const views = [[0,['score']],[2,['door','mirrorWall']]];
const rectangle = (i,target) => regions[i].patches[target][0].map(v => Math.round(v*1400/420));

async function directStudy(room,select,lamp,upper,passage) {
  const { renderer } = room;
  const balance = new WhiteBalance();
  balance.update(3000,0);
  const white = [];
  temperatureRGB(3000,white);
  const frames = [];
  for (const [i,targets] of views) {
    select(names[i]);
    for (const [mode,key,spill] of [
      ['off',false,false],['fixture',true,false],['spill',false,true],['night',true,true],
    ]) {
      lamp.renderNode.enabled = key;
      upper.renderNode.enabled = passage.renderNode.enabled = spill;
      const { image, metadata } = await captureFrame(room);
      check(renderer.scene.getLights().length === Number(key)+2*Number(spill) && !renderer.indirectLighting,
        'Lights or bake');
      const png = new Uint8Array(await crypto.subtle.digest('SHA-256',await image.arrayBuffer())).toHex();
      const display = await displayPixels(image,false);
      const linear = await scenePixels(room);
      const albedo = await scenePixels(room,renderer.albedoTextureView);
      const patches = {};
      for (const target of targets) {
        const rect = rectangle(i,target);
        patches[target] = trace(display,linear,albedo,rect,balance.matrix);
      }
      frames.push({ i, mode, png, metadata, patches });
    }
  }
  return { frames, white, matrix: Array.from(balance.matrix) };
}

window.entrance = original => window.indirectReview(false,false,null,{ original, directStudy });

// Separate browser profile. Identify texture coverage with distinct constant
// samples so the lighting traces themselves always use the normal bindings.
window.textureCoverage = async (targetsByView = views) => {
  const fetch = window.fetch;
  const tags = new Set();
  window.fetch = (url,options) => {
    const id = Number(/^\/api\/textures\/(\d+)\/file$/.exec(url)?.[1]);
    if (!id) return fetch(url,options);
    const tile = document.createElement('canvas');
    tile.width = tile.height = 16;
    const ctx = tile.getContext('2d');
    ctx.fillStyle = 'rgb('+(id%256)+','+Math.floor(id/256)+',255)';
    ctx.fillRect(0,0,16,16);
    tags.add(id);
    return new Promise(resolve => tile.toBlob(blob => resolve(new Response(blob,{ headers: {
      'Content-Type': 'image/png',
    } }))));
  };
  try {
    return await window.indirectReview(false,false,null,{ original: true, async directStudy(room,select) {
      const coverage = {};
      for (const [i,targets] of targetsByView) {
        select(names[i]);
        await captureFrame(room);
        const albedo = await scenePixels(room,room.renderer.albedoTextureView);
        for (const target of targets) {
          const counts = coverage[target] = {};
          const [x,y,w,h] = rectangle(i,target);
          for (let j=y; j<y+h; j++) for (let k=x; k<x+w; k++) {
            const p = 4*(1400*j+k);
            const id = Math.round(255*albedo[p])+256*Math.round(255*albedo[p+1]);
            const key = albedo[p+2] === 1 && tags.has(id) ? id : 'other';
            counts[key] = (counts[key] ?? 0)+1;
          }
        }
      }
      return { coverage };
    } });
  } finally {
    window.fetch = fetch;
  }
};
