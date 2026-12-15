import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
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
  assert.deepEqual(fields.overrides('Cube', 3, shader, { [key]: [8] }), { strength: 8 });
  assert.equal(fields.overrides('Cube', 4, shader, { [key]: [8] }), undefined);
  assert.equal(material[0].value.value, 5);
});

test('two owners share a pipeline but upload separate uniform buffers and retain unkeyed fields', () => {
  const writes = new Map();
  const device = {
    createBuffer: () => ({}), createBindGroup: options => options,
    queue: { writeBuffer: (buffer, offset, data) => writes.set(buffer, [...new Float32Array(data)]) },
  };
  const exports = {};
  const source = readFileSync(new URL('../src/Renderer/Materials/Material.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, { exports, GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2 }, require: id =>
      id === '../Gpu' ? { gpu: { device } } : id === '../../Animation/Material' ? fields : {} });
  const shader = { properties: [
    { name: 'strength', dataType: 'float', value: 2 },
    { name: 'tint', dataType: 'color', value: [1, 0, 0, 1] },
  ] };
  const data = new Float32Array(5);
  const pipeline = { fragmentStageBindings: {
    properties: shader.properties.map(field => ({ name: field.name, value: field })),
    structuredView: { arrayBuffer: data.buffer, set: ({ strength, tint }) => data.set([strength, ...tint]) },
  } };
  const material = new exports.default(shader, pipeline, [], []);
  material.shaderId = 4;
  const a = {}, b = {};
  const first = material.instance(a, 'Cube', { 'material:Cube:4:float:legacy_strength': [7] });
  const second = material.instance(b, 'Cube', { 'material:Cube:4:color:legacy_tint': [0, 1, 0, 0.5] });
  const values = m => writes.get(m.fragBindings.uniformsBuffer);
  assert.deepEqual(values(first), [7, 1, 0, 0, 1]);
  assert.deepEqual(values(second), [2, 0, 1, 0, 0.5]);
  assert.deepEqual(values(material), [2, 1, 0, 0, 1]);
  assert.equal(first.pipeline, second.pipeline);
  assert.equal(material.instance(a, 'Cube', { 'material:Cube:4:float:legacy_strength': [3] }), first);
  assert.deepEqual(values(first), [3, 1, 0, 0, 1]);
  assert.equal(material.instance(a, 'Cube', undefined), material);
});
