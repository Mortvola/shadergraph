/* global structuredClone */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeOutline, decodeOutlineDefinition, defaultOutlineDefinition, outlineEdge, outlineLimits,
} from '../../src/Renderer/Drawables/Shapes/OutlineDefinition.ts';
import fixtures from './outline-fixtures.json' with { type: 'json' };

const definition = (outline, dimensions = {}) =>
  decodeOutlineDefinition({ ...defaultOutlineDefinition, outline, ...dimensions });

test('the default unit footprint and reversed table loop retain the first seam', () => {
  const { rectangle, reversed } = fixtures;
  assert.deepEqual(defaultOutlineDefinition, { width: 1, depth: 1, tolerance: 0.00025, outline: rectangle });
  const dims = { width: 0.7112, depth: 1.27 };
  const table = definition(rectangle, dims);
  const opposite = definition(reversed, dims);
  const seam = { x: -0.3556, z: -0.635 };
  assert.deepEqual(outlineEdge(table, 0), [seam, { x: 0.3556, z: -0.635 }]);
  for (let i = 0; i < 4; i++) assert.deepEqual(outlineEdge(table, i), outlineEdge(opposite, 3 - i).reverse());
  assert.deepEqual(outlineEdge(table, 3)[1], seam);
  for (const i of [-1, 4, 1.5, NaN]) assert.throws(() => outlineEdge(table, i), RangeError);
});

// Independent cubic evaluation at t = 1/2, before subdivision.
function midpoint([a, b, c, d], key) {
  return (a[key] + 3 * b[key] + 3 * c[key] + d[key]) / 8;
}

test('incoming and outgoing offsets scale independently on a concave scallop and curved closure', () => {
  const dims = { width: 2, depth: 4 };
  const scallop = outlineEdge(definition(fixtures.scallop, dims), 1);
  assert.deepEqual(scallop, [
    { x: -0.5, z: -2 }, { x: -0.25, z: -1 }, { x: 0.25, z: -1 }, { x: 0.5, z: -2 },
  ]);
  assert.equal(midpoint(scallop, 'z'), -1.25);
  const curved = definition(fixtures.curvedClosure, dims);
  const end = outlineEdge(curved, 3);
  assert.deepEqual(end, [{ x: -1, z: 2 }, { x: -1.5, z: 1 }, { x: -1.5, z: -1 }, { x: -1, z: -2 }]);
  assert.equal(midpoint(end, 'x'), -1.375);
  assert.deepEqual(end[3], outlineEdge(curved, 0)[0]);
  assert.equal(outlineEdge(curved, 0).length, 2);
});

test('the atomic snapshot owns every knot and handle and survives a JSON round trip', () => {
  const source = structuredClone(fixtures.scallop);
  const result = definition(source);
  source[1].outgoing.z = 100;
  source[2].incoming.x = 100;
  source.pop();
  assert.deepEqual(result.outline, fixtures.scallop);
  assert.deepEqual(decodeOutlineDefinition(JSON.parse(JSON.stringify(result))), result);
  assert(Object.isFrozen(result) && Object.isFrozen(result.outline));
  assert(result.outline.every(Object.isFrozen));
  assert.throws(() => { result.outline[1].outgoing.x = 1; }, TypeError);
  assert.throws(() => { result.outline[2].incoming.z = 1; }, TypeError);
});

test('structural decoding rejects partial handles, sparse arrays and non-authored data', () => {
  const { rectangle, unpairedClosure } = fixtures;
  assert.throws(() => decodeOutline(unpairedClosure), /edge 4/);
  const loop = structuredClone(rectangle);
  loop[0].outgoing = { x: 0, z: 0 };
  assert.throws(() => decodeOutline(loop), /edge 1/);
  loop[1].incoming = { x: 0, z: 0 };
  assert.equal(outlineEdge(definition(loop), 0).length, 4);
  for (const patch of [{ outgoing: null }, { outgoing: { x: 1 } }, { outgoing: { x: 1, z: 0, selected: true } },
    { z: NaN }, { x: Infinity }, { z: '1' }, { y: 0 }, { selected: true }]) {
    assert.throws(() => decodeOutline([{ ...loop[0], ...patch }, ...loop.slice(1)]), RangeError);
  }
  delete loop[1];
  assert.throws(() => decodeOutline(loop), /knot 2/);
  assert.throws(() => definition(rectangle, { zoom: 1 }), RangeError);
});

test('work limits bound knot counts and scaling requires positive float32 lengths', () => {
  assert.deepEqual(outlineLimits, { minKnots: 3, maxKnots: 256, maxSubdivisionDepth: 12, maxSegments: 4096 });
  const loop = n => Array.from({ length: n }, (_, i) =>
    ({ x: Math.cos(2 * Math.PI * i / n), z: Math.sin(2 * Math.PI * i / n) }));
  for (const n of [3, 256]) assert.equal(decodeOutline(loop(n)).length, n);
  for (const n of [2, 257]) assert.throws(() => decodeOutline(loop(n)), RangeError);
  for (const key of ['width', 'depth', 'tolerance']) {
    for (const n of [0, -1, Infinity, NaN, Number.MIN_VALUE, Number.MAX_VALUE]) {
      assert.throws(() => definition(fixtures.rectangle, { [key]: n }), RangeError);
    }
  }
  const huge = structuredClone(fixtures.curvedClosure);
  huge[0].incoming.x = 2;
  assert.throws(() => outlineEdge(definition(huge, { width: 3e38 }), 3), /float32/);
});

test('topology fixtures isolate a closing-edge crossing and collapse after float32 rounding', () => {
  const crossing = definition(fixtures.crossing);
  const [a, b] = outlineEdge(crossing, 1);
  const [c, d] = outlineEdge(crossing, 3);
  const side = (p, q, r) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  assert(side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0);
  const [p, q] = outlineEdge(definition(fixtures.float32Collapse), 1);
  assert.notEqual(p.x, q.x);
  assert.equal(Math.fround(p.x), Math.fround(q.x));
  assert.equal(p.z, q.z);
});
