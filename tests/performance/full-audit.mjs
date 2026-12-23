/* global window, document, performance, crypto, AbortController, TextEncoder */
import { check } from '../inspector/input.mjs';
import { descendants, referenceKey } from '../../src/Scene/SceneObjectReference';
import { lightingRecord, decodeBake } from '../../src/Scene/IndirectStorage';
import { indirectInputs } from '../../src/Scene/IndirectInputs';
import { openProjectRoom } from './environment-room.mjs';
import { tableStudy } from './lighting-review.mjs';
import { scenePixels } from './camera-review.mjs';
import { captureFrame } from './capture-frame.mjs';
import { names } from './room-fixture.mjs';
import { setup, digest } from './full-room.mjs';
import { luma, traceTexels } from './full-transport.mjs';

const index = (x,y) => 4*(y*1400+x);
const regions = [[864,24],[940,39],[892,190],[685,269],[1037,164],[839,27],[965,38],[890,128],[680,207]];

async function views(room) {
  const hashes = [];
  for (const name of names) {
    room.study.select(name);
    const { image } = await captureFrame(room);
    hashes.push(new Uint8Array(await crypto.subtle.digest('SHA-256', await image.arrayBuffer())).toHex());
  }
  return hashes;
}

async function inspect(room, table, result) {
  const { renderer, draw, study: { scene }, copy } = room;
  const runtime = scene.indirectRuntime;
  const sheet = document.createElement('canvas');
  sheet.width = 900;
  sheet.height = 680;
  const crop = (x,y) => sheet.getContext('2d').drawImage(copy,640,0,450,340,x,y,450,340);
  result.directViews = await views(room);
  result.direct = await digest(await draw(true));
  crop(0,0);
  const direct = await scenePixels(room);
  const shadows = () => tableStudy(room,() => draw(true),
    () => copy.getContext('2d').getImageData(0,0,1400,1050).data,'table');
  result.directShadow = await shadows();
  await draw();
  const stages = result.ms = {};
  let start = performance.now();
  let last = start;
  window.markStage = name => {
    const now = performance.now();
    stages[name] = +(now-last).toFixed(2);
    last = now;
  };
  await runtime.bake('Full');
  window.markStage('publish');
  check(runtime.status === 'Ready', runtime.error || 'Bake failed');
  stages.total = +(last-start).toFixed(2);
  const { bake, saved } = window.studyBake;
  const { levels, coefficients, valid, visibility, ...metadata } = saved;
  result.storage = { metadata: new TextEncoder().encode(JSON.stringify(metadata)).length,
    levels: levels.map(l => l.byteLength), coefficients: coefficients.byteLength, valid: valid.byteLength,
    visibility: visibility.byteLength, checksum: saved.checksum };
  result.fullViews = await views(room);
  result.full = await digest(await draw(true));
  crop(450,0);
  const full = await scenePixels(room);
  const active = renderer.indirectLighting;
  const atlas = await scenePixels(room,active.targetView);
  result.memory = { resident: active.residentBytes, draws: active.draws, atlas: bake.atlas.pageBytes,
    size: bake.atlas.size, gutter: bake.atlas.gutter, mapped: bake.atlas.mapped, covered: bake.covered };
  result.fullShadow = await shadows();
  await draw();
  const labels = new Map();
  result.movable = 0;
  for (const { node, address } of descendants(scene.root,false)) {
    const key = referenceKey(address);
    labels.set(key,node.sceneObject.name.get());
    if (node.meshDrawable && (node === table || node.isAncestor(table))) {
      check(!node.renderNode.isStatic && !bake.atlas.placements.has(key)
        && !window.studyBake.snapshot.offsets.has(key),'Table baked');
      result.movable++;
    }
  }
  // Central subset of the camera 3 tabletop highlight patch in both poses.
  function tabletop(light, coverage) {
    let sum = 0, hits = 0;
    for (let y = 648; y < 668; y++) for (let x = 925; x < 965; x++) {
      const i = index(x,y);
      sum += luma(light,i);
      if (coverage?.[i+3] > 0.5) hits++;
    }
    return { mean: sum/800, hits };
  }
  result.table = { direct: tabletop(direct), full: tabletop(full,atlas) };
  const pose = table.transformRuntime.beginPosePreview();
  try {
    const [x,y,z] = table.transformRuntime.position;
    check(pose.update([x+0.15,y,z],[...table.transformRuntime.rotation]),'Move failed');
    result.moved = await digest(await draw(true));
    result.table.moved = tabletop(await scenePixels(room),await scenePixels(room,active.targetView));
    check(renderer.indirectLighting === active && active.current() && runtime.status === 'Ready','Lost bake');
  } finally {
    pose.release();
  }
  check(await digest(await draw(true)) === result.full,'Pose reset changed image');
  const wall = room.study.nodes.find(n => n.sceneObject.name.get() === 'West wall').sceneObject;
  const position = [...wall.components.Transform.translate.get()];
  wall.updateComponent('Transform',{ translate: [position[0]+0.1,...position.slice(1)] },false);
  await draw();
  result.stale = runtime.status;
  check(!renderer.indirectLighting && !active.residentBytes,'Stale binding retained');
  start = performance.now();
  wall.updateComponent('Transform',{ translate: position },false);
  do {
    await draw();
    check(performance.now()-start < 15000, runtime.error || runtime.status);
  } while (runtime.status !== 'Ready');
  stages.restore = +(performance.now()-start).toFixed(2);
  result.restored = await digest(await draw(true));
  const input = indirectInputs(scene,renderer);
  last = performance.now();
  const stored = await lightingRecord('22/261',new AbortController().signal);
  window.markStage('read');
  const { receivers } = input.layout();
  window.markStage('relayout');
  const decoded = await decodeBake('22/261',input.inputs,stored,receivers);
  window.markStage('decode');
  check(await renderer.setIndirectLighting(scene.root,decoded),'Could not bind restored bake');
  await room.device.queue.onSubmittedWorkDone();
  window.markStage('rebind');
  check(await digest(await draw(true)) === result.full,'Decode changed image');
  async function shader(expression) {
    window.inspectShader = code => code.replace('textureSample(atlas, filtering, r.uv)',expression);
    check(await renderer.setIndirectLighting(scene.root,bake),'Diagnostic binding failed');
    await draw(true);
    return scenePixels(room,renderer.indirectLighting.targetView);
  }
  const coords = await shader('vec4f(floor(r.uv*vec2f(textureDimensions(atlas))),0.,1.)');
  const nearest = await shader('textureLoad(atlas,vec2i(r.uv*vec2f(textureDimensions(atlas))),0)');
  crop(0,340);
  delete window.inspectShader;
  check(await renderer.setIndirectLighting(scene.root,bake,false),'Field unavailable');
  await draw(true);
  crop(450,340);
  const field = await scenePixels(room);
  result.table.field = tabletop(field);
  result.image = sheet.toDataURL('image/webp',0.98);
  result.points = regions.map(([cx,cy],k) => {
    let x = cx, y = cy, count = 0;
    for (let j = cy-6; j <= cy+6; j++) for (let i = cx-6; i <= cx+6; i++) {
      const a = index(i,j);
      if (atlas[a+3] > 0.5) count++;
      if (k < 5 && luma(full,a)-luma(direct,a) > luma(full,index(x,y))-luma(direct,index(x,y))) {
        x = i;
        y = j;
      }
    }
    const a = index(x,y);
    return { x,y,count, hit: atlas[a+3], texel: [coords[a],coords[a+1]], direct: luma(direct,a),
      full: luma(full,a), field: luma(field,a), filtered: luma(atlas,a), nearest: luma(nearest,a) };
  });
  traceTexels(window.studyBake,labels,result.points);
  await runtime.clear();
  result.cleared = await digest(await draw(true));
  check(!renderer.indirectLighting && !scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length,
    'Unexpected edit or binding');
}

window.fullAudit = async () => {
  const room = await openProjectRoom(22,261);
  try {
    const result = { adapter: room.device.adapterInfo.architecture };
    await inspect(room,await setup(room),result);
    return result;
  } finally {
    await room.close();
  }
};
