/* global requestAnimationFrame, GPUShaderStage, window, document, performance, setTimeout */
import { showBackground } from './background-mode.mjs';
import { environmentLighting } from '../../src/Renderer/shaders/functions/environmentLighting';
import { diffuseEnvironment } from './diffuse-baseline.mjs';
import { brdfBytes } from '../../src/Environment/EnvironmentMemory.ts';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { checkRoomRuntime } from './room-runtime.mjs';
import { traceFirstUse } from './coat-cost.mjs';
import { stats, gpuTimes, playbackTimes } from './frame-times.mjs';
import { measureCoat } from './coat-storage.mjs';
import { measureMaps } from './material-maps.mjs';
import { checkPbr, checkPbrScene } from '../rendering/pbr.mjs';
import { checkLayout } from '../rendering/deferred-layout.mjs';
import { outputFormat, positionFormat } from '../../src/Renderer/RenderSettings';
import Playback from '../../src/Animation/Playback';
import Project from '../../src/Project/Types/Project';
import { store } from '../../src/State/store';
import Renderer from '../../src/Renderer/Renderer';
import { gpu } from '../../src/Renderer/Gpu';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import { textureManager } from '../../src/Renderer/Textures/TextureManager';
import { check } from '../inspector/input.mjs';
import { trackGeometry } from '../rendering/geometry-probe.mjs';
import { materialLab } from '../rendering/material-lab.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const bytes = buffers => [...buffers].reduce((sum, buffer) => sum + buffer.size, 0);
const drawable = n => n.meshDrawable ?? n.cubeDrawable;
const names = ['Reference Photo', 'Reference Photo 2', 'Reference Photo 3'];

export async function room(renderer, projectId, sceneId) {
  const project = store.project = new Project();
  await project.open(projectId);
  const scene = await project.getAllItemsOfType('scene').find(x => x.itemId === sceneId)?.getItem();
  check(scene?.defaultCameraNode?.sceneObject.name.get() === names[0], 'Expected the saved Reference Photo view');
  renderer.playback = new Playback(scene.root, project.clips);
  renderer.viewMode = 'output';
  scene.renderScene();
  const nodes = [];
  const cameras = new Map();
  function visit(node) {
    if (node.meshRuntime || node.cubeRuntime) nodes.push(node);
    if (node.cameraRuntime) cameras.set(node.sceneObject.name.get(), node);
    node.children.forEach(visit);
  }
  visit(scene.root);
  check(nodes.length === 1159 && names.every(name => cameras.has(name)), 'Expected the refined Geometry Study');
  const saved = { defaultCamera: scene.defaultCamera, defaultCameraRevision: scene.defaultCameraRevision };
  return {
    scene, nodes,
    cameras: names.map(name => {
      const { cameraRuntime, transformRuntime } = cameras.get(name);
      return { name, fieldOfView: cameraRuntime.fieldOfView,
        translate: transformRuntime.position, rotate: transformRuntime.rotation };
    }),
    select(name) {
      const node = cameras.get(name);
      // Rebind only in this isolated browser. setDefaultCamera would enqueue a save.
      scene.bindDefaultCamera({ ...saved, defaultCamera: { ...saved.defaultCamera, nodeId: node.id } });
      check(scene.defaultCameraNode === node, 'Missing ' + name);
    },
    dispose() {
      scene.bindDefaultCamera(saved);
      project.releaseScenes(scene);
    },
  };
}

async function uploads(queue, instances, draw, target) {
  const write = queue.writeBuffer;
  const writes = [];
  queue.writeBuffer = function(buffer, offset, data, start = 0, size) {
    const stride = data.BYTES_PER_ELEMENT ?? 1;
    writes.push({ buffer, size: size === undefined ? data.byteLength - start * stride : size * stride });
    return write.call(this, buffer, offset, data, start, size);
  };
  try {
    await draw();
    check(writes.length > 0 && writes.every(w => Number.isSafeInteger(w.size) && w.size >= 0), 'Invalid upload count');
    const material = target?.meshDrawable.material.fragBindings.uniformsBuffer;
    return { writes: writes.length, bytes: bytes(writes),
      instanceBytes: bytes(writes.filter(w => instances.has(w.buffer))),
      editedMaterialWrites: target && writes.filter(w => w.buffer === material).length };
  } finally {
    queue.writeBuffer = write;
  }
}

// Run after timing and capture. Only the isolated browser's fragment uniforms change.
async function checkWood(nodes, draw, ctx) {
  const coated = nodes.map(n => drawable(n).material).filter(m => m.pipeline.settings.coat);
  const materials = [...new Set(coated)];
  check(coated.length === 145 && materials.length === 18, 'Unexpected wood assignments');
  check(new Set(materials.map(m => m.pipeline)).size === 1, 'Wood finishes did not share a pipeline');
  const saved = materials.map(m => m.fragBindings.defaults.ClearCoat);
  check(saved.every(v => v > 0 && v <= 1), 'Missing wood coverage');
  const changed = await changedPixels(materials, 'ClearCoat', 0, draw, ctx);
  check(changed > 1000, 'Missing clear coat response');
  return changed;
}

async function checkSurfaces(nodes, draw, ctx) {
  const parts = nodes.map(n => drawable(n).material).filter(m => m.fragBindings.defaults?.Metallic !== undefined);
  const materials = [...new Set(parts)];
  check(parts.length === 81 && materials.length === 14, 'Unexpected interior surface assignments');
  check(new Set(materials.map(m => m.pipeline)).size === 1, 'Interior surfaces did not share a pipeline');
  const metals = materials.filter(m => m.fragBindings.defaults.Metallic > 0);
  check(metals.length === 3, 'Unexpected metal count');
  return {
    metallic: await changedPixels(metals, 'Metallic', 0, draw, ctx),
    roughness: await changedPixels(materials, 'Roughness', 0.15, draw, ctx),
  };
}

async function changedPixels(materials, field, value, draw, ctx) {
  const saved = materials.map(m => m.fragBindings.defaults[field]);
  const read = () => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
  const before = read();
  try {
    for (const m of materials) m.updateProperty(GPUShaderStage.FRAGMENT, field, value);
    await draw(true);
    const edited = read();
    let changed = 0;
    for (let i = 0; i < before.length; i += 4) {
      if (before[i] !== edited[i] || before[i+1] !== edited[i+1] || before[i+2] !== edited[i+2]) changed++;
    }

    return changed;
  } finally {
    materials.forEach((m, i) => m.updateProperty(GPUShaderStage.FRAGMENT, field, saved[i]));
    await draw(true);
    check(!read().some((v, i) => v !== before[i]), field + ' did not restore');
  }
}

export async function createViewport() {
  const renderer = store.mainView = await Renderer.create();
  renderer.scene.removeNode(renderer.floor);
  const canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 1050;
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(canvas.width, canvas.height, 4 / 3);
  return { renderer, canvas };
}

export async function waitForMeshes(nodes, start) {
  while (nodes.some(n => n.meshLoading || !drawable(n))) {
    check(!nodes[0].scene.treeError && performance.now() - start < 30000,
      nodes[0].scene.treeError || 'Scene load timed out');
    await wait(5);
  }
}

function loadedTextures() {
  return [...textureManager.textures.values()].flatMap(t => [t.texture, t.explicitTexture]).filter(Boolean);
}

// Match Renderer.updateFrame scheduling without the editor UI. Leave CPU and GPU
// work overlapped until the end of each camera run.
window.roomPlayback = async (frames, project, scene, order) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  const { renderer, canvas } = await createViewport();
  document.body.append(canvas);
  const fixture = await room(renderer, project, scene);
  const views = {};
  const warmup = 30;
  device.pushErrorScope('validation');
  try {
    await waitForMeshes(fixture.nodes, performance.now());
    for (const index of order) {
      const name = names[index];
      fixture.select(name);
      renderer.playback.play();
      try {
        views[name] = await playbackTimes(renderer, device, warmup, frames);
      } finally {
        renderer.playback.stop();
      }
    }
    return { adapter: device.adapterInfo?.architecture, width: canvas.width, height: canvas.height, warmup, views };
  } finally {
    fixture.dispose();
    canvas.remove();
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
};

window.roomLifetime = async pairs => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  const { renderer } = await createViewport();
  const probe = trackGeometry(device, () => true, { meshInstancesOnly: true });
  const roots = [];
  const rows = [];
  device.pushErrorScope('validation');
  try {
    for (const [project, scene] of pairs) {
      const fixture = await room(renderer, project, scene);
      const row = { project };
      try {
        const { nodes } = fixture;
        roots.push(new WeakRef(nodes[0].scene.root));
        await waitForMeshes(nodes, performance.now());
        const before = probe.counts.draws;
        renderer.scene.updateTransforms();
        await renderer.drawScene(performance.now());
        await device.queue.onSubmittedWorkDone();
        row.draws = probe.counts.draws - before;
        row.geometry = probe.live.size;
        row.instances = probe.instances.size;
      } finally {
        fixture.dispose();
      }
      const textures = loadedTextures();
      row.after = { geometry: probe.live.size, instances: probe.instances.size,
        subscriptions: materialManager.placements.size, materialItems: materialManager.materialItems.size,
        materials: materialManager.materials.size, textures: textures.length,
        sampledTextureBytes: textures.reduce((sum, t) => sum + t.width * t.height * 4, 0) };
      rows.push(row);
    }
    window.retainedRoots = () => roots.filter(ref => ref.deref()).length;
    return rows;
  } finally {
    probe.restore();
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
};

window.renderBaseline = async (frames, projectId, sceneId, mode = 'lab', order) => {
  const pbr = !projectId && mode !== 'lab';
  const surfaces = mode === 'surfaces';
  const wood = surfaces || mode === 'wood';
  const roomMaterials = surfaces ? 116 : wood ? 110 : 100;
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  check(outputFormat === 'rgba16float' && positionFormat === 'rgba32float', 'Revisit attachment budget');
  device.pushErrorScope('validation');
  const { renderer, canvas } = await createViewport();
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const captures = {};
  const probe = trackGeometry(device, () => true, { meshInstancesOnly: true });
  const { counts, instances } = probe;
  const trace = mode === 'coat' ? traceFirstUse(device) : undefined;
  let fixture;
  try {
    const start = performance.now();
    fixture = projectId ? await room(renderer, projectId, sceneId)
      : materialLab(renderer, device, mode === 'maps' || mode === 'coat' ? 'standard' : mode);
    const { nodes } = fixture;
    await waitForMeshes(nodes, start);
    const materials = new Set(nodes.map(n => (n.meshRuntime ?? n.cubeRuntime).materialId));
    for (const id of materials) check(!materialManager.getRenderError(id), 'Material failed ' + id);
    check(materials.size === (projectId ? roomMaterials : 6), 'Unexpected material count');
    const batches = () => new Set(nodes.map(n => drawable(n).drawable)).size;
    async function draw(capture, playing = false) {
      const before = counts.instances;
      const begin = performance.now();
      if (playing) await renderer.renderFrame(begin, 0);
      else {
        renderer.scene.updateTransforms();
        await renderer.drawScene(begin);
      }
      const submitted = performance.now();
      if (capture) ctx.drawImage(canvas, 0, 0);
      await device.queue.onSubmittedWorkDone();
      check(counts.instances - before === nodes.length, 'Missing or duplicate placements');
      return { host: submitted - begin, elapsed: performance.now() - begin };
    }
    const firstFrame = await draw();
    trace?.stop();
    const coldMs = performance.now() - start;
    const cold = { ...counts };
    const warm = await uploads(device.queue, instances, draw);
    const textures = loadedTextures();
    // Each assigned material in these scenes has one map. Shared legacy/sRGB maps require both uploads.
    const roomTextures = roomMaterials;
    check(textures.length === (projectId ? roomTextures : 1), 'Unexpected loaded textures ' + textures.length);
    const memory = { geometryBytes: bytes(probe.live), instanceBytes: bytes(instances),
      sampledTextureBytes: textures.reduce((sum, t) => sum + t.width * t.height * 4, 0),
      deferredColorBytes: canvas.width * canvas.height * 32 };
    async function measure(edit, playing = false) {
      const times = [];
      for (let i = 0; i < frames; i++) {
        const begin = performance.now();
        edit?.(i);
        const editMs = performance.now() - begin;
        const t = await draw(false, playing);
        times.push({ host: t.host + editMs, elapsed: t.elapsed + editMs });
      }
      return { host: stats(times.map(t => t.host)), completed: stats(times.map(t => t.elapsed)) };
    }
    async function capture(key) {
      await draw(true);
      captures[key] = copy.toDataURL('image/webp', 0.97);
      const sample = (x, y = 762) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
      return { lit: sample(551), unlit: sample(849), spheres: [198, 533, 867, 1202].map(x => sample(x, 463)) };
    }
    if (mode === 'coat') {
      const firstUse = { coldMs, firstFrame, calls: trace.calls };
      check(trace.calls.filter(c => c.coat).length === 1, 'Missing first coat pipeline');
      const { results, lighting, cached } = await measureCoat({
        renderer, device, fixture, draw, ctx, capture, measure, batches, frames,
        writes: target => uploads(device.queue, instances, draw, target),
      });
      check(counts.builds === cold.builds && counts.buffers === cold.buffers &&
        counts.instanceBuffers === cold.instanceBuffers && !counts.writes, 'Geometry churn');
      const batchCount = batches();
      fixture.dispose();
      fixture = undefined;
      check(!probe.live.size && !instances.size, 'Coat lab retained mesh buffers');
      return { results, lighting, firstUse, cached, captures, memory, batches: batchCount,
        adapter: device.adapterInfo?.architecture,
        width: canvas.width, height: canvas.height };
    }
    if (mode === 'maps') {
      const maps = await measureMaps({
        fixture, device, probe, draw, capture, measure, batches, bytes, stats,
        timing: () => gpuTimes(renderer, draw, frames),
        writes: target => uploads(device.queue, instances, draw, target),
      });
      fixture.dispose();
      fixture = undefined;
      check(!probe.live.size && !instances.size, 'Mapped lab retained mesh buffers');
      return { ...maps, captures, adapter: device.adapterInfo?.architecture,
        width: canvas.width, height: canvas.height };
    }
    const views = order ? {} : undefined;
    const still = !order ? await measure() : undefined;
    const gpuFrame = !order ? await gpuTimes(renderer, draw, frames, true) : undefined;
    let edit, controls;
    if (projectId) {
      if (wood) controls = {};
      for (const [i, name] of names.entries()) {
        fixture.select(name);
        await capture('room-' + (i + 1));
        if (wood) {
          const coat = await checkWood(nodes, draw, ctx);
          controls[name] = surfaces ? { coat, ...await checkSurfaces(nodes, draw, ctx) } : coat;
        }
      }
      if (surfaces) {
        for (const field of ['metallic', 'roughness']) {
          check(Object.values(controls).some(view => view[field] > 100), 'Missing response to ' + field);
        }
      }
      check(new Set(Object.values(captures)).size === 3, 'Duplicate camera captures');
      if (surfaces) edit = await checkRoomRuntime(nodes, device.queue, draw, batches, ctx);
      if (order) {
        for (const index of order) {
          const name = names[index];
          fixture.select(name);
          await draw();
          const before = counts.draws;
          const uploadsPerFrame = await uploads(device.queue, instances, draw);
          const draws = counts.draws - before;
          const view = views[name] = { draws, batches: batches(), uploads: uploadsPerFrame, still: await measure() };
          view.gpu = await gpuTimes(renderer, draw, frames, true);
          renderer.playback.play();
          try {
            await draw(false, true);
            view.playback = await measure(undefined, true);
          } finally {
            renderer.playback.stop();
          }
          if (surfaces) {
            const target = nodes.find(n => drawable(n).material.fragBindings.defaults?.Metallic > 0);
            const handle = (target.meshRuntime ?? target.cubeRuntime).material.parameter('Roughness');
            try {
              handle.value = 0.25;
              await draw();
              view.edit = await measure(i => { handle.value = i % 2 ? 0.25 : 0.75; });
            } finally {
              handle.reset();
              await draw();
            }
            check(batches() === view.batches, 'Edit changed batch count after reset');
          }
        }
      }
    } else {
      const left = await capture(mode + '-left');
      fixture.light.transformRuntime.setRotation(-0.42, 1.22, 0);
      const right = await capture(mode + '-right');
      check(left.unlit.every((v, i) => Math.abs(v - 128) <= 2 && v === right.unlit[i]), 'Unlit gray changed');
      check(Math.abs(left.lit[0] - right.lit[0]) > 12, 'Lit gray did not follow the key');
      check(left.spheres.every(rgb => rgb[0] > 0) && new Set(left.spheres.map(String)).size === 4, 'Missing swatch');
      controls = { left, right };
      fixture.light.transformRuntime.setRotation(-0.42, -0.65, 0);
      const target = nodes[0];
      const pipeline = target.meshDrawable.material.pipeline;
      check(nodes.slice(0, 4).every(n => n.meshDrawable.material.pipeline === pipeline), 'Swatch pipeline reuse');
      const tint = target.meshRuntime.material.parameter(mode === 'standard' ? 'baseColor' : 'tint');
      const change = i => { tint.value = [i % 2 ? 0.5 : 0.3, 0.115, 0.052, 1]; };
      change(0);
      const changed = await uploads(device.queue, instances, draw, target);
      const unchanged = await uploads(device.queue, instances, draw, target);
      check(changed.editedMaterialWrites === 1 && unchanged.editedMaterialWrites === 0, 'Material dirty tracking');
      await draw(true);
      const red = ctx.getImageData(198, 463, 1, 1).data[0];
      check(red < left.spheres[0][0] && ctx.getImageData(533, 463, 1, 1).data[0] === left.spheres[1][0],
        'Tint edit must affect only the target');
      let index = 1;
      const toggle = () => change(index++);
      edit = { changed, unchanged, ...await measure(toggle),
        gpuFrame: await gpuTimes(renderer, () => { toggle(); return draw(); }, frames) };
    }
    if (pbr) {
      await checkPbr(device);
      await checkPbrScene(renderer, fixture, draw, ctx);
      check(nodes[0].meshDrawable.material.pipeline === nodes[1].meshDrawable.material.pipeline,
        'PBR edits replaced the pipeline');
    }
    check(counts.builds === cold.builds && counts.buffers === cold.buffers && !counts.writes, 'Geometry churn');
    return { projectId, sceneId, cameras: fixture.cameras, layout: projectId ? undefined : checkLayout(),
      attachmentLimit: device.limits.maxColorAttachmentBytesPerSample, adapter: device.adapterInfo?.architecture,
      width: canvas.width, height: canvas.height,
      placements: nodes.length, materials: materials.size, batches: batches(), coldMs, cold, warm, memory,
      still, gpuFrame, controls, edit, captures, views };
  } finally {
    trace?.stop();
    try {
      fixture?.dispose();
    } finally {
      probe.restore();
    }
    if (order) check(!probe.live.size && !instances.size, 'Room retained mesh buffers');
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
};

// Queue completion and the next display callback are separate milestones.
// Keep the canvas attached and avoid readbacks until both frames are measured.
window.backgroundFirstUse = async (project, scene, prepare) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const { renderer, canvas } = await createViewport();
  canvas.style.width = 'min(100%, 120vh)';
  document.body.append(canvas);
  const device = gpu.device;
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  await nextFrame();
  const start = performance.now();
  const fixture = await room(renderer, project, scene);
  const live = renderer.environment;
  const result = { adapter: device.adapterInfo.architecture, prepare };
  try {
    fixture.select(names[0]);
    showBackground(fixture.scene, true);
    renderer.environment = undefined;
    await waitForMeshes(fixture.nodes, start);
    async function draw() {
      check(!document.hidden, 'Benchmark tab hidden');
      const trace = traceFirstUse(device);
      const begin = performance.now();
      try {
        renderer.scene.updateTransforms();
        await renderer.drawScene(begin);
        const submitMs = performance.now() - begin;
        await device.queue.onSubmittedWorkDone();
        const completed = performance.now();
        return { submitMs, firstMs: completed - begin, fromOpenMs: completed - start,
          callbackFromOpenMs: (await nextFrame()) - start, pipelines: trace.calls };
      } finally {
        trace.stop();
      }
    }
    result.direct = await draw();
    const before = performance.now();
    if (prepare) await renderer.combinePass.prepareBackground();
    result.preparedMs = performance.now() - before;
    while (!live.binding) {
      check(!live.error && performance.now() - start < 30000, live.error || 'Environment timeout');
      await wait(5);
    }
    renderer.environment = live;
    result.sky = await draw();
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    await renderer.drawScene(performance.now());
    copy.getContext('2d').drawImage(canvas, 0, 0);
    result.capture = copy.toDataURL('image/webp', 0.97);
    return result;
  } finally {
    renderer.environment = live;
    fixture.dispose();
    canvas.remove();
  }
};

// Use the same scene and cameras for all variants. The disabled case detaches
// the renderer binding locally without saving or releasing the prepared cube.
window.diffuseRoom = async (projectId, sceneId, reverse, frames, samples, candidates, compare, background) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  const { renderer, canvas } = await createViewport();
  document.body.append(canvas);
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const probe = trackGeometry(device, () => true, { meshInstancesOnly: true });
  const start = performance.now();
  const fixture = await room(renderer, projectId, sceneId);
  const live = renderer.environment;
  const result = { adapter: device.adapterInfo.architecture, width: canvas.width, height: canvas.height,
    settings: { assetId: live.assetId, intensity: live.intensity, rotation: live.rotation },
    cameras: fixture.cameras, views: {}, captures: {} };
  const createModule = device.createShaderModule;
  async function draw(capture = false, submitted) {
    renderer.scene.updateTransforms();
    await renderer.drawScene(performance.now());
    submitted?.();
    if (capture) ctx.drawImage(canvas, 0, 0);
    await device.queue.onSubmittedWorkDone();
  }
  device.pushErrorScope('validation');
  try {
    check(live.assetId, 'Expected an assigned HDR in the independent copy');
    while (!live.binding) {
      check(!live.error && performance.now() - start < 30000, live.error || 'Environment timeout');
      await wait(5);
    }
    result.readyFromOpenMs = performance.now() - start;
    await waitForMeshes(fixture.nodes, start);
    const order = reverse ? [2, 1, 0] : [0, 1, 2];
    result.residentBytes = environmentCubes.usage.residentBytes;
    const modes = candidates ?? (compare ? ['off', 'diffuse', 'on'] : ['off', 'on']);
    if (background) modes.push('sky');
    if (reverse) modes.reverse();
    let wasDiffuse = false;
    for (const mode of modes) {
      const key = Array.isArray(mode) ? mode.join('_') : mode;
      if (background) showBackground(fixture.scene, mode === 'sky');
      if (compare) {
        // Rebuild only the lazy environment pipelines when switching shader variants.
        if (renderer.combinePass && (mode === 'diffuse' || wasDiffuse)) renderer.combinePass.environment = undefined;
        wasDiffuse = mode === 'diffuse';
        device.createShaderModule = mode !== 'diffuse' ? createModule : function(desc) {
          if (desc.label !== 'Deferred environment lighting') return createModule.call(this, desc);
          check(desc.code.includes(environmentLighting), 'Environment shader changed');
          return createModule.call(this, { ...desc, code: desc.code.replace(environmentLighting, diffuseEnvironment) });
        };
      }
      renderer.environment = mode === 'off' ? undefined : live;
      if (Array.isArray(mode)) {
        live.intensity = mode[0];
        live.rotation = mode[1] * Math.PI / 180;
      }
      const views = result.views[key] = {};
      for (const index of order) {
        const name = names[index];
        fixture.select(name);
        const trace = traceFirstUse(device);
        const begin = performance.now();
        let submitted;
        try { await draw(false, () => { submitted = performance.now(); }); } finally { trace.stop(); }
        const submitMs = submitted - begin;
        const firstMs = performance.now() - begin;
        await draw(true);
        result.captures[key + '-' + (index + 1)] = copy.toDataURL('image/webp', 0.97);
        if (candidates) continue;
        const before = probe.counts.draws;
        const writes = await uploads(device.queue, probe.instances, draw);
        const draws = probe.counts.draws - before;
        check(draws === 244, 'Unexpected room draw count');
        const timing = await gpuTimes(renderer, draw, samples, true);
        renderer.playback.play();
        try {
          const playback = await playbackTimes(renderer, device, 30, frames);
          views[name] = { firstMs, submitMs, pipelines: trace.calls, draws, writes, timing, playback };
        } finally {
          renderer.playback.stop();
        }
      }
    }
  } finally {
    if (compare) device.createShaderModule = createModule;
    renderer.environment = live;
    fixture.dispose();
    canvas.remove();
    probe.restore();
    await device.queue.onSubmittedWorkDone();
    result.released = environmentCubes.usage;
    check(result.released.allocatedBytes === brdfBytes && !probe.live.size && !probe.instances.size,
      'Room resources retained');
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
  return result;
};
