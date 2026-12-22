/* global window, performance, crypto, Response */
import { check } from '../inspector/input.mjs';
import { box,origin } from './environment-room.mjs';
import { probeResidentBytes } from '../../src/Renderer/ProbeCapture';
import { gpuTimes } from './frame-times.mjs';
import { captureFrame } from './capture-frame.mjs';
import { scenePixels } from './camera-review.mjs';
import { displayPixels } from './calibration-room.mjs';
import { regions,sampleRegions,round } from './calibration-metrics.mjs';
import { leather,piano,table,trials,targets } from './reflection-settings.mjs';
import './diffuse.mjs';

const overhead = { 734: 617,736: 619,766: 650 };

function material(record,values) {
  const { id,properties } = record;
  const texture = leather[id] ?? overhead[id];
  check(record.shaderId === (texture ? 51 : 52),'Unexpected material '+id);
  if (texture) check(properties[0].value.value === texture,'Unexpected source texture');
  const fields = ['Veneer','Gain','BaseRoughness','ClearCoat','CoatRoughness'];
  const params = texture ? [texture,...values] : [properties[0].value.value,properties[1].value.value,...values];
  return { ...record,shaderId: 52,properties: fields.map((name,i) => ({
    name,propertyId: name,builtin: false,value: { dataType: i ? 'float' : 'texture2D',value: params[i] },
  })) };
}

const decode = Array.from({ length: 256 },(_,i) => i/255 <= 0.04045 ? i/255/12.92 : ((i/255+0.055)/1.055)**2.4);
function profile(display,rect) {
  const [x,y,w,h] = rect.map(v => Math.round(v*1400/420));
  const pixels = [];
  let edge = 0;
  for (let j=0; j<h; j++) for (let i=0; i<w; i++) {
    const p = 4*((y+j)*1400+x+i);
    const Y = 0.228975*decode[display[p]]+0.691739*decode[display[p+1]]+0.079286*decode[display[p+2]];
    if (i) edge += Math.abs(Y-pixels.at(-1).Y);
    pixels.push({ i,j,Y });
  }
  pixels.sort((a,b) => a.Y-b.Y);
  const median = pixels[Math.floor(pixels.length/2)].Y;
  const peak = pixels[Math.floor(pixels.length*0.99)].Y;
  let weight = 0, sx = 0, sy = 0, xx = 0;
  for (const { i,j,Y } of pixels) {
    const d = Math.max(0,Math.min(Y,peak)-(median+peak)/2);
    weight += d;
    sx += i*d;
    sy += j*d;
    xx += i*i*d;
  }
  check(weight > 0,'No contrast');
  const cx = sx/weight;
  return { peak: round(peak),median: round(median),edge: round(edge/((w-1)*h)),
    x: round(x+cx),y: round(y+sy/weight),width: round(2*Math.sqrt(Math.max(0,xx/weight-cx*cx))) };
}

// Reproject the fixed tabletop patch using its measured world height.
// The camera translates along its right vector with no rotation. Subtract
// the matched probe-off pixels to isolate the reflected contribution.
function tableSignal(linear,{ pose,lens },dx) {
  const [x,y,w,h] = regions[2].patches.tableHighlights[0].map(v => Math.round(v*1400/420));
  const focal = 525/Math.tan(lens.fieldOfView*Math.PI/360);
  const output = [];
  for (let j=y; j<y+h; j++) for (let i=x; i<x+w; i++) {
    const dy = ((i+0.5-700)*pose[1]+(525-j-0.5)*pose[5])/focal-pose[9];
    const depth = (0.4572-(pose[13]-dx*pose[1]))/dy;
    const u = i-focal*dx/depth;
    const p = (1400*j+Math.floor(u))*4;
    const Y = k => 0.2126*linear[k]+0.7152*linear[k+1]+0.0722*linear[k+2];
    output.push(Y(p)+(u-Math.floor(u))*(Y(p+4)-Y(p)));
  }
  return output;
}

window.reflection = async name => {
  const trial = trials[name];
  const bounds = trial.box ?? box;
  const center = trial.center ?? origin;
  const overrides = new Map();
  for (const [key,ids] of Object.entries({ piano,table,leather: Object.keys(leather).map(Number) })) {
    if (trial[key]) for (const id of ids) overrides.set(id,trial[key]);
  }
  const clones = new Map();
  const fetch = window.fetch;
  const changed = {};
  window.fetch = async (url,options) => {
    const id = Number(/^\/api\/materials\/(\d+)$/.exec(url)?.[1]);
    if (clones.has(id)) {
      const source = await (await fetch('/api/materials/'+clones.get(id),options)).json();
      const result = material(source,[1,0.95,0,0.95]);
      changed[id] = result.properties.map(p => p.value.value);
      return Response.json({ ...result,id });
    }
    const response = await fetch(url,options);
    if (trial.fixture && /^\/api\/tree-nodes\/260\//.test(url)) {
      const tree = await response.json();
      // Only these placements reference the temporary clones. The source
      // materials are shared with visible objects elsewhere in the room.
      const root = tree.objects.find(o => o.name === 'Entrance ceiling fixture');
      const visit = node => {
        for (const c of tree.components.filter(c => c.sceneObjectId === node.sceneObjectId)) {
          const src = c.props.materialId;
          if (overhead[src]) {
            c.props.materialId = 100000+src;
            clones.set(100000+src,src);
          }
        }
        for (const child of node.children) visit(tree.nodes.find(n => n.id === child));
      };
      visit(tree.nodes.find(n => n.sceneObjectId === root.id));
      if (trial.overhead) for (const o of tree.objects) {
        if (['Ceiling return','Ceiling above door'].includes(o.name)) {
          visit(tree.nodes.find(n => n.sceneObjectId === o.id));
        }
      }
      check(clones.size === (trial.overhead ? 3 : 2),'Fixture materials');
      return Response.json(tree);
    }
    if (!overrides.has(id)) return response;
    const record = await response.json();
    const result = material(record,overrides.get(id));
    changed[id] = result.properties.map(p => p.value.value);
    return Response.json(result);
  };
  try {
    return await window.diffuse('direct',async (room,select) => {
      const { renderer,device,draw,study } = room;
      check(Object.keys(changed).length === overrides.size+clones.size,'Missing material');
      const frames = [], images = {}, timing = {};
      const direct = new Map(), signals = [];
      for (const probe of [false,true]) {
        select(2);
        await draw();
        if (probe) {
          const start = performance.now();
          await renderer.refreshProbe(center,() => true,bounds);
          await device.queue.onSubmittedWorkDone();
          timing.refreshMs = round(performance.now()-start);
          check(renderer.probeBinding,'Probe missing');
        }
        const binding = renderer.probeBinding;
        const mode = probe ? 'on' : 'off';
        await draw();
        timing[mode] = await gpuTimes(renderer,draw,15,true);
        for (const i of [0,1,2]) {
          select(i);
          async function read(dx) {
            const { image,metadata } = await captureFrame(room);
            const display = await displayPixels(image,false);
            const linear = await scenePixels(room);
            const patches = sampleRegions(display,linear,regions[i].patches);
            for (const target of targets[i]) patches[target].profile = profile(display,regions[i].patches[target][0]);
            const png = new Uint8Array(await crypto.subtle.digest('SHA-256',await image.arrayBuffer())).toHex();
            if (i === 2 && trial.motion) {
              const light = tableSignal(linear,metadata,dx);
              if (probe) signals.push(light.map((v,j) => v-direct.get(dx)[j]));
              else direct.set(dx,light);
            }
            frames.push({ mode,i,dx,metadata,png,patches });
            if (!dx) images[mode+'-'+(i+1)] = await draw(true);
            check(renderer.probeBinding === binding,'Lost probe');
            return metadata;
          }
          const { pose } = await read(0);
          if (i === 1) continue;
          const transform = study.scene.defaultCameraNode.transformRuntime;
          const { translate,rotate } = study.cameras[i];
          const preview = transform.beginPosePreview();
          try {
            for (const dx of [-0.035,0.035]) {
              check(preview.update(translate.map((v,j) => v+dx*pose[j]),rotate),'Pose failed');
              await read(dx);
            }
          } finally {
            preview.release();
          }
        }
      }
      let motion;
      if (trial.motion) {
        const [middle,left,right] = signals;
        const mean = a => round(a.reduce((s,v) => s+v,0)/a.length);
        motion = { mean: signals.map(mean),
          difference: mean(left.map((v,j) => Math.abs(v-right[j]))),pixels: middle.length };
      }
      return { frames,images,timing,changed,box: bounds,origin: center,probeResidentBytes,motion };
    });
  } finally {
    window.fetch = fetch;
  }
};

window.reflectionReferences = async () => {
  const result = {};
  for (const [i,{ photo,patches }] of regions.entries()) {
    const file = await (await window.fetch('/api/review/'+photo)).blob();
    const pixels = await displayPixels(file,true);
    const samples = sampleRegions(pixels,null,patches);
    const row = result[photo] = {};
    for (const key of targets[Math.min(2,i)]) {
      row[key] = { Y: samples[key].Y, bright: samples[key].bright, profile: profile(pixels,patches[key][1]) };
    }
  }
  return { photos: result };
};

window.sweep = () => window.diffuse('direct',async (room,select) => {
  select(2);
  await room.draw();
  const rows = [];
  for (const y of [0.8,1.1,1.3,1.55]) {
    const settings = { ...box,fadeDistance: 0.25,sizeY: 2*y };
    await room.renderer.refreshProbe([0,y,0.55],() => true,settings);
    for (const x of [1.35,1.7,2.2]) for (const z of [1.7,2.1,2.6]) {
      room.renderer.updateProbeSettings({ ...settings,sizeX: x,sizeZ: z });
      const { image } = await captureFrame(room);
      const display = await displayPixels(image,false);
      const linear = await scenePixels(room);
      const { tableHighlights:p } = sampleRegions(display,linear,regions[2].patches);
      rows.push({ Y:p.Y,rg:p.rg,bg:p.bg,...profile(display,regions[2].patches.tableHighlights[0]),
        sizeX:x,sizeZ:z,centerY:y });
    }
  }
  return { rows };
});
