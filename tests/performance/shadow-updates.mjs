import ShadowCasterCache from '../../src/Renderer/RenderPasses/ShadowCasterCache';
import { check } from '../inspector/input.mjs';
import { names } from './room-fixture.mjs';

// Observe the real layers and submitted ranges only on untimed frames.
export async function recordLayers(renderer, draw) {
  const depth = renderer.pointShadows[0].depthPass;
  const render = depth.renderLayer;
  const layers = [];
  depth.renderLayer = function(encoder, layer, casters, label, timestamps, mode) {
    const point = renderer.pointShadows.findIndex(pass => pass.layers.includes(layer));
    let runs = 0, instances = 0;
    for (const ranges of casters.values()) {
      runs += ranges.length;
      for (const range of ranges) instances += range.count;
    }
    layers.push({ point, label, runs, instances, ...(mode && { mode }) });
    render.call(this, encoder, layer, casters, label, timestamps, mode);
  };
  try {
    await draw();
    return layers;
  } finally {
    depth.renderLayer = render;
  }
}

// Compare the first partial update to a forced, unculled rebuild. A retained
// face must be correct before any reference draw can repair it.
export async function verifyShadows(renderer, study, table, draw, copy) {
  const passes = [...renderer.pointShadows, renderer.spotShadows];
  const cache = ShadowCasterCache.prototype;
  const filter = cache.forLayer;
  const [x, y, z] = table.position;
  const rotate = [...table.rotation];
  const results = [];
  async function compare(label) {
    const layers = await recordLayers(renderer, () => draw('check'));
    const actual = copy.toDataURL();
    try {
      cache.forLayer = casters => casters;
      for (const pass of passes) pass.invalidate();
      const full = await recordLayers(renderer, () => draw('check'));
      check(full.length === 13 && full.every(l => l.runs > 0), 'Missing full shadow control');
      check(copy.toDataURL() === actual, 'Shadow mismatch at ' + label);
    } finally {
      cache.forLayer = filter;
    }
    const repeated = await recordLayers(renderer, () => draw());
    check(!repeated.length, 'Unchanged shadow rebuilt at ' + label);
    results.push({ label, layers: layers.length, runs: layers.reduce((n, l) => n + l.runs, 0) });
  }
  for (const name of names) {
    study.select(name);
    await draw();
    const pose = table.beginPosePreview();
    try {
      for (const dx of [0.15, -0.15, 0.075]) {
        check(pose.update([x + dx, y, z], rotate), 'Lost table pose');
        await compare(name + ' offset ' + dx);
      }
    } finally {
      pose.release();
    }
    try {
      table.enabled = false;
      await compare(name + ' hidden');
    } finally {
      table.enabled = true;
    }
    await compare(name + ' restored');
  }
  // A later pass can fail after encoding shadows and before queue submission.
  // Those cached matrices describe a frame that never reached the GPU.
  const combine = renderer.combinePass;
  const render = combine.render;
  const rejected = new Error('Test abandoned encoder');
  const pose = table.beginPosePreview();
  try {
    check(pose.update([x + 0.15, y, z], rotate), 'Lost retry pose');
    combine.render = () => { throw rejected; };
    try {
      await draw();
      throw new Error('Expected combine failure');
    } catch (error) {
      if (error !== rejected) throw error;
    } finally {
      combine.render = render;
    }
    await compare('retry');
    check(results.at(-1).layers === 13, 'Retry reused unsubmitted depth');
  } finally {
    pose.release();
  }
  return results;
}
