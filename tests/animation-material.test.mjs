import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';
import ts from 'typescript';
import MaterialRuntime from '../src/Renderer/Materials/MaterialRuntime.ts';
import * as fields from '../src/Animation/Material.ts';
import { bind, insertKey, createClip, evaluate, propertySpec, rootPosition } from '../src/Animation/Clip.ts';

test('material tracks round-trip independent axes including W and alpha, with strict channel counts', () => {
  for (const [dataType, labels] of Object.entries(fields.labels)) {
    const field = { name: 'test', propertyId: 'stable', dataType };
    const key = fields.materialKey('Cube', 42, field);
    const target = bind(rootPosition, key);
    assert.deepEqual(propertySpec(key).labels, labels);
    let clip = createClip();
    for (const [i, axis] of [...'xyzw'].entries()) {
      const before = clip;
      clip = insertKey(clip, axis, 0, 0, target);
      clip = insertKey(clip, axis, 2, (i + 1) * 2, target);
      if (i >= labels.length) assert.equal(clip, before);
    }
    const saved = JSON.parse(JSON.stringify(clip));
    assert.deepEqual(Object.values(evaluate(saved, 1, target)), labels.map((_, i) => i + 1));
    assert.deepEqual(evaluate(saved, 1, bind(rootPosition, fields.materialKey('ParticleSystem', 42, field))), {});
  }
  assert.equal(fields.materialKey('Cube', 42, { dataType: 'texture2D' }), undefined);
});

test('a legacy override and clip survive renaming while replacement fields and shaders stay unbound', () => {
  const original = { name: 'glow', dataType: 'float', value: 2 };
  const material = [{ name: 'glow', value: { dataType: 'float', value: 5 } }];
  const renamed = { ...original, name: 'strength', propertyId: fields.fieldId(original) };
  const replacement = { ...original, propertyId: 'different' };
  const shader = { properties: [replacement, renamed] };
  const key = fields.materialKey('Cube', 3, original);
  assert.equal(fields.materialValues('Cube', 3, shader, material)[key][0], 5);
  assert.equal(fields.materialValues('Cube', 3, shader, material)[fields.materialKey('Cube', 3, replacement)][0], 2);
  const runtime = new MaterialRuntime('Cube');
  fields.materialValues('Cube', 3, { properties: [original] }, material, runtime);
  const handle = runtime.parameter('glow');
  handle.value = 8;
  fields.materialValues('Cube', 3, shader, material, runtime);
  assert.equal(runtime.parameter('strength'), handle);
  assert.equal(runtime.parameter('glow').value, 2);
  const plan = fields.compileUniforms('Cube', 3, shader, [{ name: 'strength', value: renamed }]);
  assert.deepEqual(plan, [{ name: 'strength', key, size: 1 }]);
  const state = new fields.UniformValues(plan, { strength: 5 });
  state.update(runtime, { strength: 5 });
  assert.equal(state.values.strength, 8);
  fields.materialValues('Cube', 4, shader, material, runtime);
  assert.equal(handle.valid, false);
  assert.throws(() => { handle.value = 7; });
  assert.equal(runtime.writes, 0);
  assert.equal(material[0].value.value, 5);
});

function loadMaterial(device) {
  const exports = {};
  const source = readFileSync(new URL('../src/Renderer/Materials/Material.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, { exports, GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2 }, require: id =>
      id === '../Gpu' ? { gpu: { device } } : id === '../../Animation/Material' ? fields : {} });
  return exports.default;
}

test('partial stage edits retain independent defaults and retry the complete values after a failed write', () => {
  let fail = false;
  const device = {
    createBuffer: () => ({ writes: [] }), createBindGroup: options => options,
    queue: { writeBuffer(buffer, offset, data) {
      if (fail) throw new Error('Rejected upload');
      buffer.writes.push([...new Float32Array(data)]);
    } },
  };
  const Material = loadMaterial(device);
  const property = (name, value) => ({ name, value: { dataType: Array.isArray(value) ? 'vec2f' : 'float', value } });
  const properties = [property('gain', 1), property('offset', [0, 0])];
  const stage = () => {
    const data = new Float32Array(3);
    return { properties, structuredView: { arrayBuffer: data.buffer, set(values) {
      if (values.gain !== undefined) data[0] = values.gain;
      if (values.offset) data.set(values.offset, 1);
    } } };
  };
  const pipeline = { vertexStageBindings: stage(), fragmentStageBindings: stage() };
  const shader = { properties: [{ name: 'gain', dataType: 'float', value: 1 }] };
  const vector = [2, 3];
  const overrides = [property('offset', vector)];
  const material = new Material(shader, pipeline, [], [], overrides, overrides, 4);
  const other = new Material(shader, pipeline, [], [], undefined, undefined, 4);
  const vertex = material.vertBindings.uniformsBuffer.writes;
  const fragment = material.fragBindings.uniformsBuffer.writes;
  assert.deepEqual(vertex, [[1, 2, 3]]);
  assert.deepEqual(fragment, [[1, 2, 3]]);
  vector[0] = 9;
  material.updateProperty(1, 'gain', 2);
  assert.deepEqual(vertex.at(-1), [2, 2, 3]);
  material.setPropertyValues(1, [property('gain', 2), property('offset', [2, 3])]);
  assert.equal(vertex.length, 2);
  fail = true;
  assert.throws(() => material.setPropertyValues(1, overrides), /Rejected upload/);
  fail = false;
  other.updateProperty(1, 'gain', 5);
  material.setPropertyValues(1, overrides);
  assert.deepEqual(vertex.at(-1), [2, 9, 3]);
  assert.equal(vertex.length, 3);

  const runtime = new MaterialRuntime('Cube');
  runtime.setPose({ 'material:Cube:4:float:legacy_gain': [7] });
  const instance = material.instance(runtime);
  const writes = instance.fragBindings.uniformsBuffer.writes;
  assert.deepEqual(writes, [[7, 2, 3]]);
  material.updateProperty(2, 'gain', 4);
  material.instance(runtime);
  assert.equal(writes.length, 1);
  material.setPropertyValues(2, [property('gain', 6), ...overrides]);
  assert.deepEqual(fragment, [[1, 2, 3], [4, 2, 3], [6, 9, 3]]);
  material.instance(runtime);
  assert.deepEqual(writes.at(-1), [7, 9, 3]);
  material.setPropertyValues(2, overrides);
  material.updateProperty(2, 'unconnected', 5);
  material.instance(runtime);
  assert.equal(fragment.length, 3);
  assert.equal(writes.length, 2);
});

test('two owners share a pipeline but upload separate uniform buffers and retain unkeyed fields', () => {
  let uploads = 0;
  const writes = new Map();
  const device = {
    createBuffer: () => ({}), createBindGroup: options => options,
    queue: { writeBuffer: (buffer, offset, data) => { uploads++; writes.set(buffer, [...new Float32Array(data)]); } },
  };
  const Material = loadMaterial(device);
  const shader = { properties: [
    { name: 'strength', dataType: 'float', value: 2 },
    { name: 'tint', dataType: 'color', value: [1, 0, 0, 1] },
  ] };
  const data = new Float32Array(5);
  const pipeline = { fragmentStageBindings: {
    properties: shader.properties.map(field => ({ name: field.name, value: field })),
    structuredView: { arrayBuffer: data.buffer, set: ({ strength, tint }) => data.set([strength, ...tint]) },
  } };
  const material = new Material(shader, pipeline, [], [], undefined, undefined, 4);
  const a = new MaterialRuntime('Cube'), b = new MaterialRuntime('Cube');
  const strength = 'material:Cube:4:float:legacy_strength';
  const tint = 'material:Cube:4:color:legacy_tint';
  const pose = { [strength]: [7] };
  a.setPose(pose);
  b.setPose({ [tint]: [0, 1, 0, 0.5] });
  const first = material.instance(a);
  const second = material.instance(b);
  const values = m => writes.get(m.fragBindings.uniformsBuffer);
  assert.deepEqual(values(first), [7, 1, 0, 0, 1]);
  assert.deepEqual(values(second), [2, 0, 1, 0, 0.5]);
  assert.deepEqual(values(material), [2, 1, 0, 0, 1]);
  assert.equal(first.pipeline, second.pipeline);
  const before = uploads;
  a.setPose({ [strength]: [7] });
  assert.equal(material.instance(a), first);
  assert.equal(uploads, before);
  a.setPose(pose);
  assert.equal(material.instance(a), first);
  pose[strength][0] = 3;
  a.setPose(pose);
  assert.equal(material.instance(a), first);
  assert.deepEqual(values(first), [3, 1, 0, 0, 1]);
  fields.materialValues('Cube', 4, shader, [], a);
  const color = a.parameter('tint');
  color.value = [1, 1, 0, 1];
  color.value = [1, 0, 1, 1];
  a.setPose({ [tint]: [0, 0, 0, 0] }, { [tint]: 1 });
  assert.deepEqual(values(material.instance(a)), [2, 0, 0, 1, 1]);
  color.value = [0.5, 0, 1, 1];
  assert.equal(material.instance(a), first);
  assert.equal(uploads, before + 2);
  a.setPose();
  assert.deepEqual(values(material.instance(a)), [2, 0.5, 0, 1, 1]);
  assert.deepEqual(values(second), [2, 0, 1, 0, 0.5]);
  material.updateProperty(2, 'strength', 8);
  assert.equal(material.instance(a), first);
  assert.deepEqual(values(first), [8, 0.5, 0, 1, 1]);
  a.setPose(undefined, undefined, true);
  assert.equal(material.instance(a), material);
  a.setPose();
  assert.equal(material.instance(a), first);
  a.reset();
  assert.equal(material.instance(a), material);
  assert.equal(uploads, before + 5);
});

test('live parameter writes validate the entire value and retain independent channel storage', () => {
  for (const [dataType, labels] of Object.entries(fields.labels)) {
    const runtime = new MaterialRuntime('ParticleSystem');
    const size = labels.length;
    const value = size === 1 ? 1 : Array(size).fill(1);
    const field = { propertyId: 'stable', name: 'Glow', dataType, value };
    const key = fields.materialKey(runtime.slot, 1, field);
    fields.materialValues(runtime.slot, 1, { properties: [field] }, [], runtime);
    const handle = runtime.parameter('Glow');
    assert.equal(handle, runtime.parameter('stable'));
    const channels = runtime.channels(key);
    const input = Array(size).fill(2);
    handle.value = size === 1 ? 2 : input;
    input[0] = 99;
    assert.deepEqual(channels, Array(size).fill(2));
    if (size > 1) assert.ok(Object.isFrozen(handle.value));
    const revision = runtime.revision;
    const unchanged = handle.value;
    handle.value = unchanged;
    for (const n of [NaN, Infinity, Number.MAX_VALUE]) {
      assert.throws(() => { handle.value = size === 1 ? n : [...input.slice(1), n]; }, RangeError);
    }
    assert.throws(() => { handle.value = []; }, TypeError);
    assert.equal(runtime.revision, revision);
    handle.reset();
    assert.deepEqual(handle.value, value);
    assert.equal(runtime.channels(key), channels);
    runtime.clear();
    assert.throws(() => handle.value);
  }
});

test('shader edits coalesce during compilation and only the latest layout reaches waiting drawables', async () => {
  const mobx = await import('mobx');
  const exports = {};
  const source = readFileSync(new URL('../src/Renderer/Materials/MaterialManager.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const shaders = new Map();
  const shaderManager = { shaders, getShader: async id => shaders.get(id) };
  const started = Promise.withResolvers(), first = Promise.withResolvers();
  const compiled = [], published = [];
  const material = { create: async (_type, _vertices, descriptor) => {
    compiled.push(descriptor.shaderDescriptor);
    if (compiled.length === 1) {
      started.resolve();
      await first.promise;
    }
    return {
      descriptor,
      setPropertyValues() { published.push(descriptor.shaderDescriptor); },
      async updateTextures() {},
    };
  } };
  const imports = {
    mobx, '../../Animation/Material': fields, '../shaders/ShaderManager': { shaderManager },
    './Material': { default: material }, '../../State/SaveQueue': { default: class {} },
    '../Pipelines/PipelineManager': { CustomShaderPipelineError: class extends Error {} },
  };
  vm.runInNewContext(outputText, { exports, GPUShaderStage: { FRAGMENT: 2 }, require: id => imports[id] ?? {} });
  const manager = exports.materialManager;
  const original = { propertyId: 'gain', name: 'Glow', dataType: 'float', value: 2 };
  const item = { id: 1, shaderId: 4, properties: [], syncShader(shader) { this.shaderDescriptor = shader; } };
  manager.materialItems.set(1, item);
  function replace(field) {
    const descriptor = { properties: [field] };
    shaders.set(4, { descriptor });
    manager.refreshShader(4);
    return descriptor;
  }
  const initial = replace(original);
  const runtime = new MaterialRuntime('Cube');
  runtime.resolve = () => manager.resolveParameters(1, runtime);
  const handle = runtime.parameter('Glow');
  handle.value = 8;
  const request = manager.get(1, 'mesh', []);
  await started.promise;
  replace({ ...original, name: 'Strength' });
  assert.equal(runtime.parameter('Strength'), handle);
  assert.equal(handle.value, 8);
  const final = replace({ ...original, dataType: 'vec2f', value: [3, 4] });
  assert.equal(handle.valid, false);
  assert.deepEqual([...runtime.parameter('gain').value], [3, 4]);
  const other = manager.get(1, 'mesh', []);
  first.resolve();
  const result = await request;
  assert.equal(await other, result);
  assert.equal(result.descriptor.shaderDescriptor, final);
  assert.deepEqual(compiled, [initial, final]);
  assert.deepEqual(published, [final]);
  runtime.clear();
  assert.equal(manager.placements.size, 0);
});
