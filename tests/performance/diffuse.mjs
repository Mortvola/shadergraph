/* global window, crypto, Response */
import './calibration-chart.mjs';
import { check } from '../inspector/input.mjs';
import { regions, sampleRegions, round } from './calibration-metrics.mjs';
import { names } from './room-fixture.mjs';
import { displayPixels } from './calibration-room.mjs';
import { captureFrame } from './capture-frame.mjs';
import { scenePixels } from './camera-review.mjs';
import { finishes,upperColor,passageColor,ev,kelvin } from './diffuse-settings.mjs';

function override(record,finish) {
  check(record.shaderId === 51 && record.properties[0].value.value === finish.texture,'Unexpected surface');
  const values = { Surface: finish.texture, Gain: finish.gain, Metallic: 0, Roughness: 0.95 };
  return { ...record, shaderId: 53, properties: Object.entries(values).map(([name,value]) => ({
    name, propertyId: name, builtin: false, value: { dataType: name === 'Surface' ? 'texture2D' : 'float',value },
  })) };
}

function detail(display) {
  // Mean absolute adjacent green-channel difference on the score, in PNG codes.
  const [x,y,w,h] = regions[0].patches.score[0].map(v => Math.round(v*1400/420));
  let sum = 0;
  for (let j=y+1; j<y+h; j++) for (let k=x+1; k<x+w; k++) {
    const p = (1400*j+k)*4+1;
    sum += Math.abs(display[p]-display[p-4])+Math.abs(display[p]-display[p-5600]);
  }
  return round(sum/(2*(w-1)*(h-1)));
}

window.diffuse = async (mode,review) => {
  const fetch = window.fetch;
  const replaced = new Set();
  if (mode !== 'control') window.fetch = async (url,options) => {
    const response = await fetch(url,options);
    const id = Number(/^\/api\/materials\/(\d+)$/.exec(url)?.[1]);
    if (!finishes[id]) return response;
    replaced.add(id);
    return Response.json(override(await response.json(),finishes[id]));
  };
  async function study(room,select,lamp,upper,passage) {
    const frames = [], images = {};
    const scene = room.study.scene;
    check(replaced.size === (mode === 'control' ? 0 : Object.keys(finishes).length),'Missing overrides');
    async function capture(step,exposureEV = 0,whiteBalanceK = 3000) {
      for (const [i,name] of names.entries()) {
        select(name);
        scene.defaultCameraNode.sceneObject.components.Camera.applyModifications({ exposureEV,whiteBalanceK },true);
        const { image, metadata } = await captureFrame(room);
        const png = new Uint8Array(await crypto.subtle.digest('SHA-256',await image.arrayBuffer())).toHex();
        const display = await displayPixels(image,false);
        const linear = await scenePixels(room);
        const rects = { ...regions[i].patches };
        if (i === 2) {
          rects.returnWall = [[201,10,23,43]];
          rects.adjacent = [[355,260,24,15]];
          rects.doorway = [[246,2,35,92]];
        }
        const patches = sampleRegions(display,linear,rects);
        if (i === 0) patches.score.detail = detail(display);
        frames.push({ i,step,metadata,png,patches });
        if (step === 'exposure') images[step+'-'+(i+1)] = await room.draw(true);
      }
    }
    if (review) {
      upper.lightRuntime.color = upperColor;
      passage.lightRuntime.color = passageColor;
      return review(room,i => {
        select(names[i]);
        scene.defaultCameraNode.sceneObject.components.Camera.applyModifications({ exposureEV: ev },true);
      });
    }
    if (mode === 'control') await capture('control');
    upper.renderNode.enabled = passage.renderNode.enabled = false;
    if (mode !== 'bake') await capture('fixture');
    if (mode !== 'control') {
      upper.renderNode.enabled = passage.renderNode.enabled = true;
      if (mode !== 'bake') await capture('surfaces');
      upper.lightRuntime.color = upperColor;
      if (mode !== 'bake') await capture('upper');
      passage.lightRuntime.color = passageColor;
      await capture('both');
      if (mode === 'bake') {
        await scene.indirectRuntime.bake('Full');
        check(scene.indirectRuntime.status === 'Ready',scene.indirectRuntime.error || 'Bake failed');
        await capture('full');
      }
      await capture('exposure',ev);
      await capture('balance',ev,kelvin);
    }
    return { frames,images };
  }
  try {
    return await window.indirectReview(false,false,null,{ original: true, staticStudy: study });
  } finally {
    window.fetch = fetch;
  }
};
