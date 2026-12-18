/* global GPUTextureUsage, GPUBufferUsage, GPUMapMode */
import SampleTexture from '../../src/Renderer/ShaderBuilder/Nodes/SampleTexture';
import { standardPbrMaps, textureViewFormat } from '../../src/Renderer/Textures/TextureInterpretation';

export async function verifyTextureInterpretation(device, check) {
  const node = (settings) => new SampleTexture({ type: 'SampleTexture', id: 1, settings });
  const legacy = node({ magFilter: 'linear' });
  check(node().interpretation === 'legacy' && legacy.interpretation === 'legacy', 'legacy sample default');
  check(!('interpretation' in legacy.createDescriptor().settings), 'legacy graph acquired a new setting');
  check(node({ interpretation: 'unknown' }).interpretation === 'legacy', 'unknown interpretation fallback');
  const sampler = JSON.stringify(legacy.samplerSettings);
  for (const interpretation of ['srgb', 'linear']) {
    const sample = node({ magFilter: 'linear', interpretation });
    const saved = JSON.parse(JSON.stringify(sample.createDescriptor()));
    check(new SampleTexture(saved).interpretation === interpretation, 'sample interpretation round trip');
    check(JSON.stringify(sample.samplerSettings) === sampler, 'interpretation changed sampler identity');
  }

  for (const key of ['metallic', 'roughness', 'occlusion']) {
    const map = standardPbrMaps[key];
    check(map.interpretation === 'linear' && map.channels === 'r', 'separate ' + key);
  }
  check(standardPbrMaps.normal.interpretation === 'linear' && standardPbrMaps.normal.channels === 'rgb',
    'normal map must preserve RGB');
  const { baseColor, orm } = standardPbrMaps;
  check(baseColor.channels === 'rgb', 'opaque base color');
  const { occlusion, roughness, metallic } = orm.channels;
  check(occlusion + roughness + metallic === 'rgb', 'packed ORM channel order');

  // Isolate view interpretation and filtering from image import and the display transform.
  const format = textureViewFormat(legacy.interpretation);
  const color = textureViewFormat(baseColor.interpretation);
  check(format === 'rgba8unorm' && textureViewFormat(orm.interpretation) === format, 'raw texture view');
  const texture = device.createTexture({
    size: [2, 1], format, viewFormats: [color], usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  try {
    device.queue.writeTexture({ texture }, new Uint8Array([128, 64, 0, 96, 0, 0, 255, 0]), {}, [2, 1]);
    await verifySamples(device, check, texture.createView({ format }), texture.createView({ format: color }));
  } finally {
    texture.destroy();
  }
}

export async function verifySamples(device, check, raw, encoded, flipped = false) {
  const size = 4 * 4 * Float32Array.BYTES_PER_ELEMENT;
  const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const module = device.createShaderModule({ code: `
      @group(0) @binding(0) var raw: texture_2d<f32>;
      @group(0) @binding(1) var encoded: texture_2d<f32>;
      @group(0) @binding(2) var filtering: sampler;
      @group(0) @binding(3) var<storage, read_write> results: array<vec4f, 4>;
      @compute @workgroup_size(1) fn main() {
        results[0] = textureLoad(raw, vec2i(0), 0);
        results[1] = textureLoad(encoded, vec2i(0), 0);
        results[2] = textureSampleLevel(raw, filtering, vec2f(0.5), 0.0);
        results[3] = textureSampleLevel(encoded, filtering, vec2f(0.5), 0.0);
      }` });
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: raw },
        { binding: 1, resource: encoded },
        { binding: 2, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
        { binding: 3, resource: { buffer: output } },
      ],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(output, 0, read, 0, size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const actual = new Float32Array(read.getMappedRange());
    const expected = [
      ...(flipped ? [0, 0, 1, 0, 0, 0, 1, 0] : [
        128 / 255, 64 / 255, 0, 96 / 255,
        0.21586, 0.05127, 0, 96 / 255,
      ]),
      64 / 255, 32 / 255, 0.5, 48 / 255,
      0.10793, 0.025635, 0.5, 48 / 255,
    ];
    expected.forEach((value, i) => {
      check(Math.abs(actual[i] - value) < 0.003, 'texture sample ' + i + ' got ' + actual[i]);
    });
  } finally {
    read.destroy();
    output.destroy();
  }
}
