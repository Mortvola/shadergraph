/* global GPUBufferUsage, GPUMapMode, document, window, WheelEvent, performance, requestAnimationFrame */
import { radianceBytes } from '../../src/Environment/EnvironmentMemory.ts';
import { createRoot } from 'react-dom/client';
import Project from '../../src/Project/Types/Project';
import Inspector from '../../src/Inspector/Inspector';
import { store } from '../../src/State/store';
import { gpu } from '../../src/Renderer/Gpu';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { check, settle, type } from '../inspector/input.mjs';
import { stats } from './frame-times.mjs';

const now = () => performance.now();

window.measureEnvironments = async projects => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  const queue = device.queue;
  const container = document.body.appendChild(document.createElement('div'));
  container.style.width = '384px';
  const root = createRoot(container);
  const entries = [];
  for (const { id, asset } of projects) {
    const project = store.project = new Project();
    await project.open(id);
    const [entry] = project.getAllItemsOfType('environment');
    const metadata = await entry.getItem();
    check(metadata.id === asset && metadata.projectId === id, 'Wrong project metadata');
    entries.push({ project, entry });
  }

  const restore = [];
  function wrap(target, key, intercept) {
    const original = target[key];
    target[key] = intercept(original.bind(target));
    restore.push(() => { target[key] = original; });
  }
  // Instrument only the preparation command buffer. Read back after the
  // first preview draw, outside the measured first-frame interval.
  const timed = device.features.has('timestamp-query');
  const passes = [
    'Convert environment', 'Diffuse environment reduce', 'Diffuse environment convolve', 'Specular environment',
  ];
  const querySet = timed && device.createQuerySet({ type: 'timestamp', count: 8 });
  const resolve = timed && device.createBuffer({
    size: 64, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const output = timed && device.createBuffer({
    size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  if (timed) {
    restore.push(() => { output.destroy(); resolve.destroy(); querySet.destroy(); });
    wrap(device, 'createCommandEncoder', create => descriptor => {
      const encoder = create(descriptor);
      if (converting) {
        const begin = encoder.beginComputePass.bind(encoder);
        encoder.beginComputePass = options => {
          const index = passes.indexOf(options.label) * 2;
          check(index >= 0, 'Unknown preparation pass');
          return begin({ ...options, timestampWrites: {
            querySet, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1,
          } });
        };
        const finish = encoder.finish.bind(encoder);
        encoder.finish = () => {
          encoder.resolveQuerySet(querySet, 0, 8, resolve, 0);
          encoder.copyBufferToBuffer(resolve, 0, output, 0, 64);
          return finish();
        };
      }
      return encoder;
    });
  }

  async function gpuTimes() {
    if (!timed) return {};
    await output.mapAsync(GPUMapMode.READ);
    try {
      const times = new BigUint64Array(output.getMappedRange());
      const ms = i => Number(times[i + 1] - times[i]) / 1e6;
      return { conversionGpuMs: ms(0), reductionGpuMs: ms(2), convolutionGpuMs: ms(4), specularGpuMs: ms(6) };
    } finally {
      output.unmap();
    }
  }

  const counts = { downloads: 0, decodes: 0, uploads: 0, conversions: 0, draws: 0,
    textures: 0, buffers: 0, destroyed: 0 };
  const live = new Set();
  let sample;
  let converting = false;
  let completed = 0;
  device.pushErrorScope('validation');
  wrap(window, 'fetch', fetch => (url, init) => {
    check(url === '/api/environments/' + sample.id + '/file', 'Unexpected request ' + url);
    counts.downloads++;
    sample.request = now();
    return fetch(url, init);
  });
  window.recordDecode = (start, end, bytes) => {
    counts.decodes++;
    sample.downloadMs = start - sample.request;
    sample.decodeMs = end - start;
    sample.decodedBytes = bytes;
  };
  for (const [method, counter] of [['createBuffer', 'buffers'], ['createTexture', 'textures']]) {
    wrap(device, method, create => descriptor => {
      const resource = create(descriptor);
      if (descriptor.label?.startsWith('Environment ')) {
        counts[counter]++;
        live.add(resource);
        const destroy = resource.destroy.bind(resource);
        resource.destroy = () => {
          check(live.delete(resource), 'Duplicate destruction');
          counts.destroyed++;
          destroy();
        };
      }
      return resource;
    });
  }
  wrap(queue, 'writeTexture', write => (...args) => {
    const { residentBytes, allocatedBytes } = environmentCubes.usage;
    sample.residentBytes = residentBytes;
    sample.temporaryBytes = allocatedBytes - residentBytes;
    converting = true;
    counts.uploads++;
    const start = now();
    write(...args);
    sample.uploadMs = now() - start;
    sample.conversionStart = now();
  });
  wrap(queue, 'submit', submit => commands => {
    submit(commands);
    const current = sample;
    if (converting) {
      converting = false;
      counts.conversions++;
      void queue.onSubmittedWorkDone().then(() => {
        current.conversionDrainMs = now() - current.conversionStart;
      });
    } else {
      counts.draws++;
      void queue.onSubmittedWorkDone().then(() => {
        current.frameMs = now() - current.start;
        completed++;
      });
    }
  });

  async function draw(change) {
    const before = completed;
    sample.start = now();
    change();
    while (completed === before) {
      check(now() - sample.start < 10000, 'Preview timed out ' + container.innerText);
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    return sample.frameMs;
  }

  const loads = entries.map(() => []);
  const navigation = [];
  const exposure = [];
  try {
    for (let round = 0; round < 6; round++) {
      for (const [index, { project, entry }] of entries.entries()) {
        store.project = project;
        sample = { id: entry.itemId };
        const firstPreviewMs = await draw(() => root.render(<Inspector selectedItem={entry} />));
        await settle();
        const { width, height } = entry.item;
        const face = Math.ceil(width / 4);
        const resident = radianceBytes(face) + 49152;
        const scratch = Math.min(face, 32) ** 2 * 6 * 32;
        check(sample.residentBytes === resident && sample.temporaryBytes === width * height * 8 + scratch &&
          sample.decodedBytes === width * height * 8, 'Unexpected preparation memory');
        check(environmentCubes.usage.allocatedBytes === resident && live.size === 3,
          'Retained previous asset, uniform or upload');
        const { downloadMs, decodeMs, uploadMs, conversionDrainMs } = sample;
        loads[index].push({ downloadMs, decodeMs, uploadMs, conversionDrainMs, firstPreviewMs, ...await gpuTimes() });
      }
    }
    const selections = loads.flat().length;
    check(counts.draws === selections, 'Expected one draw per selection');
    const idle = counts.draws;
    for (let i = 0; i < 10; i++) await settle();
    const idleFrames = counts.draws - idle;
    check(idleFrames === 0, 'Idle preview submitted work');
    const canvas = container.querySelector('canvas');
    const slider = container.querySelector('[aria-label="Preview exposure"]');
    for (let i = 0; i < 20; i++) {
      navigation.push(await draw(() => canvas.dispatchEvent(new WheelEvent('wheel',
        { deltaX: 12, bubbles: true, cancelable: true }))));
      exposure.push(await draw(() => type(slider, i % 2 ? '0' : '1')));
    }
    check([counts.downloads, counts.decodes, counts.uploads, counts.conversions]
      .every(n => n === selections) && counts.buffers === 2 * selections && counts.textures === 3 * selections,
    'Unexpected repeated preparation');
    check(counts.draws === idle + navigation.length + exposure.length, 'Unexpected interaction draws');
    const size = [canvas.width, canvas.height];
    root.render(null);
    await settle();
    await queue.onSubmittedWorkDone();
    const usage = environmentCubes.usage;
    check(!live.size && !usage.allocatedBytes && !usage.residentBytes, 'Preview leaked GPU resources');
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return {
      adapter: device.adapterInfo.architecture, size, counts, usage,
      loads: loads.map(([first, ...repeat], i) => {
        const { width, height } = entries[i].entry.item;
        return { width, height, first: Object.fromEntries(Object.entries(first).map(([k, v]) => [k, +v.toFixed(3)])),
          repeat: Object.fromEntries(Object.keys(first).map(k => [k, stats(repeat.map(s => s[k]))])) };
      }),
      navigation: stats(navigation), exposure: stats(exposure), idleFrames,
    };
  } finally {
    root.unmount();
    container.remove();
    for (const undo of restore) undo();
    delete window.recordDecode;
  }
};
