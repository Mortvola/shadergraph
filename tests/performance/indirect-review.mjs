/* global window, performance, AbortController */
import { check } from '../inspector/input.mjs';
import { descendants, referenceKey } from '../../src/Scene/SceneObjectReference';
import { lightingRecord, decodeBake } from '../../src/Scene/IndirectStorage';
import { indirectInputs } from '../../src/Scene/IndirectInputs';
import { openRoom } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { scenePixels } from './camera-review.mjs';
import { patches, tableStudy, measure } from './lighting-review.mjs';
import { difference, regions, meanChannels } from './room-pixels.mjs';
import { time } from './receiver-study.mjs';
import { cleanSurfaces } from './clean-surfaces.mjs';

const round = v => +v.toFixed(5);
const read = () => lightingRecord('21/260',new AbortController().signal);

async function inspect(room, table) {
  const { scene } = room.study;
  const saved = await read();
  const input = indirectInputs(scene,room.renderer);
  const { receivers } = input.layout();
  const bake = await decodeBake('21/260',input.inputs,saved,receivers);
  const { atlas, levels } = bake;
  const groups = new Map();
  let movable = 0;
  for (const { node, address } of descendants(scene.root,false)) {
    if (!node.meshDrawable) continue;
    const key = referenceKey(address);
    const placement = atlas.placements.get(key);
    if (node === table || node.isAncestor(table)) {
      check(!node.renderNode.isStatic && !placement, 'Table in static bake');
      movable++;
    }
    if (!placement) continue;
    const material = node.meshDrawable.authoredMaterial;
    if (!groups.has(material)) groups.set(material,[]);
    let sum = 0, count = 0;
    for (const { tile } of placement.bindings) {
      if (typeof tile === 'string') continue;
      for (let y = tile.y+atlas.gutter; y < tile.y+tile.height-atlas.gutter; y++) {
        for (let x = tile.x+atlas.gutter; x < tile.x+tile.width-atlas.gutter; x++) {
          const p = (y*atlas.size+x)*4;
          sum += levels[0][p]+levels[0][p+1]+levels[0][p+2];
          count++;
        }
      }
    }
    if (count) groups.get(material).push({ key, name: node.sceneObject.name.get(),
      material: node.meshRuntime?.materialId ?? node.cubeRuntime?.materialId, count, mean: round(sum/(3*count)) });
  }
  const pairs = [...groups.values()].filter(g => g.length > 1).flatMap(g =>
    g.flatMap((a,i) => g.slice(i+1).map(b => [a,b])));
  const contrast = ([a,b]) => Math.abs(a.mean-b.mean);
  const pair = pairs.sort((a,b) => contrast(b)-contrast(a))[0];
  check(pair && contrast(pair) > 0 && movable === 122, 'Expected varied placement lighting and movable table');
  return { pair, movable, mapped: atlas.mapped, grid: saved.grid, checksum: saved.checksum, covered: saved.covered };
}

// The normal attachment is reused by postprocessing. Inspect the material
// tags on a separate untimed frame before allowing that reuse.
async function coverage(room, rects) {
  const { renderer, draw } = room;
  const bloom = renderer.bloomPass;
  const render = bloom.render;
  try {
    bloom.render = () => {};
    await draw();
    const data = await scenePixels(room,renderer.scratchTextureView);
    function count([x,y,w,h]) {
      let pbr = 0;
      for (let j = y; j < y+h; j++) for (let i = x; i < x+w; i++) {
        const tag = data[4*(1400*j+i)+3];
        if (tag <= -1 || tag >= 4) pbr++;
      }
      return { pbr, pixels: w*h };
    }
    return Object.fromEntries(Object.entries({ frame: [0,0,1400,1050], ...rects }).map(([k,r]) => [k,count(r)]));
  } finally {
    bloom.render = render;
  }
}

window.indirectReview = async (reverse, audit = false, workflow, options = {}) => {
  const { original = false, timing = true, directStudy } = options;
  const clean = await cleanSurfaces(!original);
  const room = await openRoom(true);
  const { renderer, study, draw, close, copy } = room;
  const { scene } = study;
  const root = scene.root;
  const find = name => root.children.find(n => n.sceneObject.name.get() === name);
  const table = find('Coffee table');
  const lamp = find('Entrance fixture 3000 K');
  const upper = find('Adjoining room above partition'), passage = find('Adjoining room through passage');
  const pixels = () => copy.getContext('2d').getImageData(0,0,1400,1050).data;
  const images = {}, motion = {}, views = [];
  const select = name => {
    study.select(name);
    scene.defaultCameraNode.sceneObject.components.Camera.applyModifications({
      colorPipeline: 'Linear HDR', exposureMode: 'Manual', exposureEV: 0,
      whiteBalanceK: 3000, tint: 0, toneMapping: 'Reinhard Shoulder',
    },true);
  };
  async function sample(i, mode) {
    images[mode+'-'+(i+1)] = await draw(true);
    const data = pixels(), linear = await scenePixels(room);
    const rects = { ...regions[i], ...patches[i], ...(i === 1 && { ceiling: [560,5,155,23] }) };
    views[i] ??= { name: names[i], rects };
    views[i][mode] = Object.fromEntries(Object.entries(rects).map(([k,r]) =>
      [k,{ display: measure(data,r).rgb, linear: meanChannels(linear,r) }]));
    if (workflow) await workflow(room,i,mode,images[mode+'-'+(i+1)]);
    return data;
  }
  async function trial(mode) {
    select(names[2]);
    motion[mode] = [];
    for (const moving of [false,true]) motion[mode].push(await time(room,table.transformRuntime,moving));
  }
  try {
    check(clean.replaced.size === clean.expected && !renderer.environment.intensity && !renderer.probeBinding,
      'Night inputs');
    check(renderer.scene.getLights().length === 3 && [lamp,upper,passage].every(n => n.active),'Night lights');
    const light = lamp.sceneObject.components.Light;
    light.applyModifications({ ...light.toDescriptor(), lightingMode: 'Physical', luminousFlux: 1800,
      useTemperature: true, temperatureK: 3000, color: [1,1,1,1] },true);
    if (directStudy) return await directStudy(room,select,lamp,upper,passage);
    if (original && !options.staticStudy) {
      for (const [i,name] of names.entries()) {
        select(name);
        await sample(i,'original');
      }
      return { views, images };
    }
    for (const n of [...study.nodes,lamp]) if (n !== table && !n.isAncestor(table)) {
      n.sceneObject.updateComponent('Transform',{ static: true },false);
    }
    check(!upper.renderNode.isStatic && !passage.renderNode.isStatic,'Spill proxies must remain live');
    if (options.staticStudy) return await options.staticStudy(room,select,lamp,upper,passage);
    const direct = [];
    for (const [i,name] of names.entries()) {
      select(name);
      direct.push(await sample(i,'direct'));
      if (audit) views[i].coverage = await coverage(room,views[i].rects);
    }
    if (audit) return { views, images };
    if (timing && !reverse) await trial('direct');
    const start = performance.now();
    // Bake twice at different poses. Identical payload checksums rule out an
    // imprint even where the live table and its direct shadow hide the floor.
    const bakeOffset = reverse ? 0.15 : 0;
    if (reverse) table.transformRuntime.translateBy(bakeOffset,0,0);
    await scene.indirectRuntime.bake('Full');
    if (reverse) table.resetRuntime();
    check(scene.indirectRuntime.status === 'Ready',scene.indirectRuntime.error || 'Bake failed');
    const bakeMs = round(performance.now()-start);
    const before = await draw(true);
    const inspection = await inspect(room,table);
    const playback = renderer.playback;
    const begin = performance.now();
    scene.removeScene();
    renderer.playback = playback;
    scene.renderScene();
    const runtime = scene.indirectRuntime;
    while (runtime.status !== 'Ready') {
      check(performance.now()-begin < 10000 && runtime.status !== 'Failed',runtime.error || runtime.status);
      await draw();
    }
    const restoreMs = round(performance.now()-begin);
    check(before === await draw(true),'Reopen changed lighting');
    const active = renderer.indirectLighting;
    const bytes = active.residentBytes;
    for (const [i,name] of names.entries()) {
      select(name);
      const baked = await sample(i,'baked');
      views[i].bounce = difference(direct[i],baked);
      for (const [label,node] of Object.entries({ upper,passage })) {
        node.renderNode.enabled = false;
        await draw(true);
        views[i][label] = difference(baked,pixels());
        node.renderNode.enabled = true;
      }
      check(await draw(true) === images['baked-'+(i+1)],'Spill did not restore');
    }
    if (!timing) return { views, images };
    const shadow = await tableStudy(room,() => draw(true),pixels,'table');
    await trial('baked');
    check(runtime.status === 'Ready' && renderer.indirectLighting === active
      && images['baked-3'] === await draw(true),'Playback changed result');
    const wall = study.nodes.find(n => n.sceneObject.name.get() === 'West wall');
    const transform = wall.sceneObject.components.Transform;
    const position = [...transform.translate.get()];
    wall.sceneObject.updateComponent('Transform',{ translate: [position[0]+0.1,...position.slice(1)] },false);
    await draw();
    check(runtime.status === 'Stale' && !renderer.indirectLighting,'Stale wall still bound');
    check((await read()).checksum === inspection.checksum,'Runtime changed saved result');
    await runtime.clear();
    wall.sceneObject.updateComponent('Transform',{ translate: position },false);
    check(await draw(true) === images['direct-3'],'Lost direct control');
    if (reverse) await trial('direct');
    return { views, inspection, shadow, motion, bakeOffset, bakeMs, restoreMs, bytes, images };
  } finally {
    clean.restore();
    await close();
  }
};
