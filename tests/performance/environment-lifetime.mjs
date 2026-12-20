/* global window, performance, Response, setTimeout */
import { runInAction } from 'mobx';
import { gpu } from '../../src/Renderer/Gpu';
import { store } from '../../src/State/store';
import { brdfBytes, environmentLimits } from '../../src/Environment/EnvironmentMemory';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { check } from '../inspector/input.mjs';
import { instrument } from './environment-counters.mjs';
import { box, openRoom, origin } from './environment-room.mjs';
import { drawable, names } from './room-fixture.mjs';
import { counters } from './render-counters.mjs';
import { playbackTimes } from './frame-times.mjs';

const now = () => performance.now();
const ms = value => +value.toFixed(3);
const memory = () => environmentCubes.usage;

async function until(test, message) {
  const start = now();
  while (!test()) {
    check(now() - start < 30000, message);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

// Open an unassigned copy in this browser only. Both the descriptor and the
// tree must agree, and the read-only proxy rejects any persistence attempt.
async function unassigned() {
  const fetch = window.fetch;
  window.fetch = async (url, init) => {
    const response = await fetch(url, init);
    if (!/^\/api\/(scenes\/259|tree-nodes\/259\/\d+)$/.test(url)) return response;
    const data = await response.json();
    check(data.environment.assetId === 6, 'Expected review panorama');
    data.environment.assetId = null;
    return Response.json(data);
  };
  try {
    return await openRoom();
  } finally {
    window.fetch = fetch;
  }
}

window.environmentLifetime = async () => {
  check(await gpu.ready(), 'Missing GPU');
  const { counts, restore } = instrument(gpu.device);
  const pipelines = [];
  const resets = [];
  for (const method of ['createComputePipelineAsync', 'createRenderPipelineAsync', 'createRenderPipeline']) {
    const original = gpu.device[method];
    gpu.device[method] = function(descriptor) {
      const label = descriptor.fragment?.module.label || descriptor.label;
      if (!/environment|HDR panorama|probe/i.test(label)) return original.call(this, descriptor);
      const begin = now();
      const result = original.call(this, descriptor);
      const record = () => pipelines.push({ method, label, ms: ms(now() - begin) });
      if (method.endsWith('Async')) result.then(record, () => {});
      else record();
      return result;
    };
    resets.push(() => { gpu.device[method] = original; });
  }
  const { renderer, device, study, env, draw, close, copy } = await unassigned();
  const { scene } = study;
  const history = () => [scene.environmentRevision, scene.undoSceneLabel, scene.redoSceneLabel].join();
  const original = history();
  const images = {}, writes = {}, timing = {}, captures = [], assignments = [];
  let preview;
  let closed = false;
  async function playback(key, edit) {
    const intensity = env.intensity;
    renderer.playback.play();
    env.intensity = intensity;
    try {
      let before;
      const binding = env.binding;
      const result = await playbackTimes(renderer, device, 30, 180, edit, () => { before = { ...counts }; });
      const delta = Object.fromEntries(Object.keys(counts).map(k => [k, counts[k] - before[k]]));
      check(env.binding === binding && history() === original, 'Runtime edit changed scene state');
      check(Object.entries(delta).every(([k, n]) => n === (edit && k === 'writes' ? 180 : 0)),
        key + ' unexpected work ' + JSON.stringify(delta));
      timing[key] = { ...result, delta };
    } finally {
      renderer.playback.stop();
    }
  }
  // Simulate a replacement snapshot without issuing saves or history commands.
  function assign(assetId) {
    runInAction(() => {
      scene.environmentState = { ...scene.environmentState, environment: { ...scene.environment, assetId } };
    });
  }
  try {
    check(env.assetId === null && !env.binding, 'Expected unassigned runtime');
    for (const [i, name] of names.entries()) {
      study.select(name);
      await draw();
      await draw(true);
      images['direct-' + (i + 1)] = copy.toDataURL();
      writes['direct-' + (i + 1)] = await counters(device.queue, draw);
    }
    await playback('unassigned');
    const empty = { ...counts, ...memory() };
    check(!empty.downloads && !empty.uniforms && !empty.pipelines && !empty.allocatedBytes, 'Unassigned work');
    for (let i = 0; i < 3; i++) {
      const previous = counts.downloads;
      const start = now();
      assign(6);
      await until(() => env.binding, 'Assignment failed');
      const ready = now();
      await draw();
      assignments.push({ readyMs: ms(ready - start), firstFrameMs: ms(now() - ready), ...memory() });
      check(counts.downloads === previous + 1, 'Expected a single fetch');
      if (i !== 2) {
        assign(null);
        await until(() => memory().allocatedBytes === brdfBytes, 'Asset release failed');
      }
    }
    const global = memory();
    await playback('saved');
    env.intensity = 0.12;
    await playback('hdr');
    env.intensity = 0.12;
    await playback('rotation', i => { env.rotation = i * Math.PI / 180; });
    await playback('intensity', i => { env.intensity = i % 2 ? 0.12 : 0.24; });
    env.reset();
    await draw();
    for (let i = 0; i < 7; i++) {
      window.probeTimes = { faces: [] };
      const start = now();
      await renderer.refreshProbe(origin, () => true, box);
      const { submitted, captured, faces, prepare, pipelineWait } = window.probeTimes;
      check(renderer.probeBinding && faces.length === 6, 'Incomplete probe');
      captures.push({ submitMs: ms(submitted - start), captureMs: ms(captured - start),
        filterMs: ms(now() - captured), prepareMs: ms(prepare), pipelineMs: ms(pipelineWait), facesMs: faces.map(ms) });
    }
    const local = memory();
    check(local.residentBytes <= environmentLimits.steadyBytes && local.peakBytes <= environmentLimits.peakBytes,
      'Exceeded environment budget');
    await draw();
    await playback('probe');
    renderer.clearProbe();
    await until(() => memory().allocatedBytes === global.residentBytes, 'Probe retained');
    const item = store.project.getItemByItemId(6, 'environment').item;
    preview = environmentCubes.acquire(item, () => {});
    check(preview.state.resource === env.binding.cube, 'Preview did not share the scene cube');
    const batches = new Set(study.nodes.map(n => drawable(n).drawable)).size;
    closed = true;
    await close();
    const shared = memory();
    check(preview.state.status === 'ready' && shared.residentBytes === global.residentBytes &&
      counts.uniforms === counts.destroyed && !renderer.environment, 'Unexpected preview ownership');
    preview.release();
    preview = undefined;
    await until(() => memory().allocatedBytes === brdfBytes, 'Last owner leaked');
    return { adapter: device.adapterInfo.architecture, batches, images, writes, timing,
      captures, assignments, pipelines, counts,
      memory: { empty, global, local, shared, released: memory() } };
  } finally {
    preview?.release();
    if (!closed) await close();
    for (const reset of resets) reset();
    restore();
  }
};
