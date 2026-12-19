/* global GPUTextureUsage, GPUBufferUsage, GPUMapMode */
import { check } from '../inspector/input.mjs';
import { lookupDirection } from './diffuse-reference.mjs';
import { brdf, indirectLighting, prefiltered } from './specular-reference.mjs';

function display([r, g, b]) {
  return [0.822462 * r + 0.177538 * g, 0.033194 * r + 0.966806 * g,
    0.017083 * r + 0.072397 * g + 0.910520 * b].map(v =>
    v <= 0.0031308 ? 12.92 * v : 1.055 * Math.min(v, 1) ** (1 / 2.4) - 0.055);
}

// Construct a constant G-buffer with a +Z normal. Coated lanes carry the
// coverage and coat roughness bytes in the sign and exponent bits.
export function payload(metal, ao, coverage, roughness = 0.5, coatRoughness = 0) {
  if (!coverage) return [metal, -1 - roughness, ao];
  function lane(value, digit, bias) {
    const bits = ((digit % 2) << 15) | ((bias + Math.floor(digit / 2)) << 10) | Math.round(1023 * value);
    return new Float16Array(new Uint16Array([bits]).buffer)[0];
  }
  const bits = coverage + 256 * Math.round(coatRoughness * 255);
  return [lane(metal, bits % 56, 1), lane(roughness, Math.floor(bits / 3136), 17),
    lane(ao, Math.floor(bits / 56) % 56, 1)];
}

// Use the renderer's actual frame uniforms and environment binding. Substitute
// controlled geometry immediately before combine and read its pre-bloom output.
export async function verifyDiffuseLighting(renderer, device, draw) {
  const live = renderer.environment;
  const combine = renderer.combinePass;
  const render = combine.render;
  const target = device.createTexture({ size: [160, 90], format: 'rgba16float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const output = target.createView();
  const read = device.createBuffer({ size: 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const base = [0.75, 0.5, 0.25];
  // At the axis of a 32² gradient cube, r=0.5 interpolates the four
  // central texels of levels 2 and 3. Symmetry cancels transverse components.
  const factors = [2, 3].map(level => {
    const offset = 1 / (32 >> level);
    const axis = [offset, offset, 1].map(v => v / Math.hypot(offset, offset, 1));
    return prefiltered(axis, level / 5, 32, (_face, _x, _y, d) => d)[2];
  });
  const factor = (factors[0] + factors[1]) / 2;
  const lut = brdf(1, 0.5), coatLut = brdf(1, 0);
  const initial = combine.environment?.group;
  check(initial, 'Scene did not bind environment lighting');
  try {
    renderer.viewMode = 'output';
    for (const { intensity = 0.25, yaw = 0, metal = 0, ao = 1, coverage = 0, mixed = false } of [
      {}, { intensity: 0 }, { intensity: 0.125 }, { yaw: Math.PI / 2 }, { yaw: -Math.PI / 2 },
      { metal: 1 }, { metal: 0.5 }, { ao: 0 }, { ao: 0.5 }, { mixed: true, ao: 0.5 },
      { coverage: 255 }, { coverage: 128, ao: 0.5 }, { coverage: 255, ao: 0 },
      { intensity: 3.4028234663852886e38 },
    ]) {
      live.intensity = intensity;
      live.rotation = yaw;
      const [z, w, alpha] = payload(metal, ao, coverage);
      combine.render = function(_view, encoder, frame, checker, debug, timing, _coat, binding) {
        check(binding === live.binding && !checker && !debug, 'Missing Output environment');
        for (const [view, clearValue] of [
          [renderer.albedoTextureView, [...base, alpha]], [renderer.positionTextureView, [0, 0, -4, 1]],
          [renderer.scratchTextureView, [0, 0, z, w]], [renderer.decalView, [0, 0, 0, 0]],
        ]) {
          const attachment = { view, clearValue, loadOp: 'clear', storeOp: 'store' };
          encoder.beginRenderPass({ colorAttachments: [attachment] }).end();
        }
        render.call(this, output, encoder, frame, checker, debug, timing, mixed || !!coverage, binding);
        encoder.copyTextureToBuffer({ texture: target }, { buffer: read }, [1, 1]);
      };
      await draw();
      await read.mapAsync(GPUMapMode.READ);
      const actual = [...new Float16Array(read.getMappedRange())];
      read.unmap();
      const direction = lookupDirection([0, 0, 1], yaw);
      const light = scale => direction.map(v => (128.5 + 100 * scale * v) / 64);
      const expected = display(indirectLighting({
        base, diffuse: light(2 / 3), specular: light(factor), lut, coat: light(1), coatLut,
        intensity, metallic: metal, ao: coverage ? Math.round(ao * 1023) / 1023 : ao, coverage: coverage / 255,
      }));
      check(expected.every((v, i) => Math.abs(actual[i] - v) < 0.004) && actual[3] === 1,
        'Environment lighting ' + [intensity, yaw, metal, ao, coverage] + ' expected ' + expected + ' got ' + actual);
      check(combine.environment.group === initial, 'Numeric edits or coat switching recreated the bind group');
    }
    check(combine.environment.coat && combine.environment.plain, 'Missing lighting variant');
  } finally {
    combine.render = render;
    renderer.viewMode = 'scene';
    live.reset();
    read.destroy();
    target.destroy();
  }
}
