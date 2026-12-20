/* global GPUBufferUsage, GPUTextureUsage */
import { check } from '../inspector/input.mjs';
import { gpu } from '../../src/Renderer/Gpu';
import { ProbeBox, ProbeLighting } from '../../src/Renderer/RenderPasses/ProbeLighting';
import { installTrace } from './ssr-pass.mjs';

// A red probe halfway through its box fade and a blue global map make
// accidental addition, replacement and loss of the box weight visible.
async function localLight(renderer, brdf) {
  const device = gpu.device;
  const cube = device.createTexture({ size: [1, 1, 6], format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const data = new Float16Array(Array.from({ length: 6 }, () => [2, 0, 0, 1]).flat());
  device.queue.writeTexture({ texture: cube }, data, { bytesPerRow: 8, rowsPerImage: 1 }, [1, 1, 6]);
  const box = new ProbeBox([-2.5, 0, -2.5], {
    enabled: true, sizeX: 6, sizeY: 6, sizeZ: 6, intensity: 1, fadeDistance: 1,
  });
  const lighting = new ProbeLighting(await renderer.combinePass.prepareProbeLighting(), box, {
    uniform, specular: cube.createView({ dimension: 'cube' }), brdf,
  });
  return { binding: { lighting }, clear() { cube.destroy(); uniform.destroy(); } };
}

const same = (a, b) => a.every((value, i) => value === b[i]);
const rgb = pixel => [...pixel.slice(0, 3)];

export async function compareReflections(renderer, lab, sky, draw, ctx, radiance) {
  const environment = renderer.environment;
  const { width, height } = ctx.canvas;
  const frame = () => ctx.getImageData(0, 0, width, height).data;
  const material = lab.receiver.cubeRuntime.material;
  const rough = material.parameter('roughness');
  const coat = material.parameter('clearCoat');
  const finish = material.parameter('coatRoughness');
  const results = {};
  const targets = enabled => {
    for (const n of [lab.a, lab.b, ...lab.ink]) n.renderNode.enabled = enabled;
  };
  const blue = [0, 0, 2, 1];
  for (const [name, global, local] of [
    ['direct', false, false], ['global', true, false], ['local', false, true], ['both', true, true],
  ]) {
    sky.specular(blue);
    renderer.environment = global ? environment : undefined;
    if (local) renderer.probe = await localLight(renderer, environment.binding.brdf);
    await draw();
    const study = await installTrace(renderer);
    const sample = async (mode, label) => {
      study.select(mode);
      return rgb(await draw(label));
    };
    const exact = async reason => {
      const center = await sample('off');
      const control = frame();
      await sample('combined');
      check(same(control, frame()), name + ' fallback changed ' + reason);
      return center;
    };
    try {
      const off = await sample('off', name + '-off');
      const legacy = ctx.getImageData(91, 110, 34, 140).data;
      const on = await sample('combined', name + '-on');
      check(legacy[0] > 0 && same(legacy, ctx.getImageData(91, 110, 34, 140).data), 'Legacy receiver changed');
      check(on[1] > off[1], name + ' missing hit');
      if (name !== 'direct') check(same(on, results.direct.on), name + ' doubled reflection ' + on);
      targets(false);
      const miss = await exact('after removing targets');
      check(same(off, miss), name + ' stale reflection');
      targets(true);
      check(same(on, await sample('combined')), name + ' failed to reveal A');
      lab.eye.transformRuntime.setPosition(10, 0, 0);
      check((await sample('combined')).every(v => v === 0), 'Stale pixel on cut');
      lab.eye.transformRuntime.setPosition(0, 0, 0);
      check(same(on, await sample('combined')), 'Failed to restore hit after camera cut');
      const result = results[name] = { off, on, miss };
      if (name === 'global') {
        sky.intensity(0);
        check(same(on, await sample('combined')), 'Zero environment intensity disabled SSR');
        sky.intensity(0.5);
        check(same(on, await sample('combined')), 'Environment gain rescaled direct reflection');
        sky.intensity(1);
        sky.specular(radiance);
        check(same(on, await sample('off')), 'Base BRDF differs from an equal-radiance cube');
        sky.specular(blue);
      }
      rough.value = 0.7;
      if (global) sky.set(0.4);
      await exact('rough base');
      if (global) sky.set(0);
      coat.value = 1;
      finish.value = 0.08;
      const dull = await sample('off');
      result.coat = await sample('combined', name + '-coat');
      check(result.coat[1] > dull[1], name + ' missing coat-only hit');
      finish.value = 0.7;
      await exact('rough coat');
      check((await sample('steps'))[0] === 0, 'Traced fully rough lobes');
      rough.value = 0.08;
      const baseOnly = await sample('off');
      check((await sample('combined'))[1] > baseOnly[1], 'Rough coat suppressed smooth base');
      finish.value = 0.08;
      result.layered = await sample('combined');
      if (name === 'global') {
        sky.specular(radiance);
        check(same(result.layered, await sample('off')), 'Layered BRDF differs from an equal-radiance cube');
        sky.specular(blue);
      }
      coat.reset();
      finish.reset();
      rough.reset();
      if (name === 'both') {
        check(off[0] > results.global.off[0] && off[2] > results.local.off[2], 'Missing box fade');
        result.sweeps = await fades(lab, rough, finish, coat, sample);
      }
    } finally {
      study.dispose();
      renderer.clearProbe();
      renderer.probe = undefined;
    }
  }
  return results;
}

async function fades(lab, rough, finish, coat, sample) {
  const sweep = async (values, set) => {
    const samples = [], gains = [];
    for (const value of values) {
      set(value);
      const confidence = (await sample('confidence'))[0];
      const on = await sample('combined');
      const off = await sample('off');
      if (confidence === 0) check(same(on, off), 'Nonzero reflection at zero confidence');
      samples.push(confidence);
      gains.push(on[1] - off[1]);
    }
    check(samples[0] >= 250 && samples.at(-1) === 0 &&
      samples.every((v, i) => i === 0 || v <= samples[i - 1]) &&
      samples.some(v => v > 0 && v < 255), 'Abrupt or reversed fade ' + samples);
    check(gains[0] > 0 && gains.at(-1) === 0 && gains.every((v, i) => !i || v <= gains[i - 1] + 1) &&
      gains.some(v => v > 0 && v < gains[0]), 'Uneven green reflection ' + gains);
    return samples;
  };
  const base = await sweep([0.2, 0.275, 0.35, 0.425, 0.5], v => { rough.value = v; });
  rough.value = 0.7;
  coat.value = 1;
  const coating = await sweep([0.2, 0.275, 0.35, 0.425, 0.5], v => { finish.value = v; });
  finish.reset();
  coat.reset();
  rough.reset();
  const eye = lab.eye.cameraRuntime;
  eye.projection = 'Orthographic';
  lab.b.renderNode.enabled = false;
  const edge = await sweep([1.18, 1.11, 1.085, 1.065, 1.04, 1], v => { eye.orthographicSize = v; });
  eye.orthographicSize = 6;
  const distance = await sweep([4.8, 5.25, 5.5, 5.75, 6.2],
    d => lab.a.transformRuntime.setPosition(d * Math.sqrt(0.75), 0, -2.51 - d / 2));
  eye.orthographicSize = 2.25;
  const wall = await sweep([1.81, 1.835, 1.85, 1.86, 1.87, 1.88, 1.9],
    x => lab.a.transformRuntime.setPosition(x, 0, -3.31));
  check(edge.some(v => v >= 80 && v <= 175), 'Lost final interval at viewport edge');
  return { base, coating, edge, distance, wall };
}
