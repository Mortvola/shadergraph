/* global window, crypto */
import { check } from '../inspector/input.mjs';
import { regions, measure } from './calibration-metrics.mjs';
import { names } from './room-fixture.mjs';
import { displayPixels } from './calibration-room.mjs';
import { captureFrame } from './capture-frame.mjs';
import { scenePixels } from './camera-review.mjs';
import './entrance.mjs';

const views = [[0,['sofa','score']],[1,['partition']],[2,['blinds','bench','underTable']]];
window.shadeTextures = () => window.textureCoverage(views);

function coverage(linear,[x,y,w,h]) {
  let pbr = 0, valid = 0;
  for (let j=y; j<y+h; j++) for (let k=x; k<x+w; k++) {
    const tag = linear[4*(1400*j+k)+3];
    check(tag === 1 || tag === 2 || tag === 3,'Unexpected receiver tag '+tag);
    if (tag >= 2) pbr++;
    if (tag === 3) valid++;
  }
  return { pixels: w*h, pbr, valid };
}

window.shade = async finish => {
  const neutral = finish === 'neutral';
  const gray = finish === 'grayLit' || finish === 'grayPbr';
  async function study(room,select,lamp,upper,passage) {
    const frames = [];
    async function capture(mode) {
      for (const [i,targets] of views) {
        select(names[i]);
        const { image, metadata } = await captureFrame(room);
        const png = new Uint8Array(await crypto.subtle.digest('SHA-256',await image.arrayBuffer())).toHex();
        const display = await displayPixels(image,false);
        const linear = await scenePixels(room);
        const input = mode === 'direct' && !gray && await scenePixels(room,room.renderer.albedoTextureView);
        const patches = {};
        for (const target of targets) {
          const rect = regions[i].patches[target][0].map(v => Math.round(v*1400/420));
          const { scene,p3,Y,bg } = measure(display,linear,1400,rect);
          patches[target] = { scene,p3,Y,bg,
            ...(input && { material: measure(display,input,1400,rect).scene }),
            ...(!gray && { coverage: coverage(linear,rect) }) };
        }
        frames.push({ i, mode, metadata, png, patches });
      }
    }
    await capture('direct');
    if (!gray) {
      for (const [mode,lights] of Object.entries({
        noUpper: [upper], noPassage: [passage], fixture: [upper,passage], off: [lamp,upper,passage],
      })) {
        for (const n of lights) n.renderNode.enabled = false;
        await capture(mode);
        for (const n of lights) n.renderNode.enabled = true;
      }
      lamp.lightRuntime.pointCastShadows = upper.lightRuntime.pointCastShadows = false;
      passage.lightRuntime.spotCastShadows = false;
      await capture('unshadowed');
      lamp.lightRuntime.pointCastShadows = upper.lightRuntime.pointCastShadows = true;
      passage.lightRuntime.spotCastShadows = true;
      if (neutral) {
        const runtime = room.study.scene.indirectRuntime;
        await runtime.bake('Full');
        check(runtime.status === 'Ready',runtime.error || 'Bake failed');
        await capture('baked');
      }
    }
    return { frames };
  }
  const options = neutral ? { staticStudy: study } : { original: true, directStudy: study };
  return window.indirectReview(false,false,null,options);
};
