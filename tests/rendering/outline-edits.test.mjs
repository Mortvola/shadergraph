import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteKnot, insertKnot, moveControl, toggleCurve } from '../../src/Inspector/outlineEdits.ts';
import { outlineEdge } from '../../src/Renderer/Drawables/Shapes/OutlineDefinition.ts';
import { sampleOutline } from '../../src/Renderer/Drawables/Shapes/sampleOutline.ts';
import table from './table-outline.json' with { type: 'json' };
import fixtures from './outline-fixtures.json' with { type: 'json' };

function coordinate([a, b, c, d], axis, t) {
  const u = 1 - t;
  return u ** 3 * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t ** 3 * d[axis];
}

for (const [name, index] of [['scallop', 1], ['curvedClosure', 3]]) {
  test('Splitting preserves the cubic and seam for ' + name, () => {
    const original = globalThis.structuredClone(fixtures[name]);
    const edge = (outline, i) => outlineEdge({ outline, width: 2, depth: 4 }, i);
    const before = edge(original, index);
    const split = insertKnot(original, index);
    assert.deepEqual(original, fixtures[name]);
    assert.equal(split.length, original.length + 1);
    assert.equal(split[0].x, original[0].x);
    assert.equal(split[0].z, original[0].z);
    for (let i = 0; i <= 100; i++) {
      const t = i / 100;
      const half = t <= 0.5 ? 0 : 1;
      for (const axis of ['x', 'z']) {
        const actual = coordinate(edge(split, index + half), axis, t * 2 - half);
        assert.ok(Math.abs(actual - coordinate(before, axis, t)) < 1e-12);
      }
    }
  });
}

test('Add and delete at the seam preserve unrelated handles', () => {
  const loop = toggleCurve(fixtures.curvedClosure, 0);
  const added = insertKnot(loop, 3, { x: -0.75, z: 0 });
  assert.equal(added[4].x, -0.75);
  assert.deepEqual(deleteKnot(added, 4), toggleCurve(fixtures.rectangle, 0));
  assert.deepEqual(deleteKnot(loop, 0), fixtures.rectangle.slice(1));
  assert.deepEqual(loop[0].incoming, fixtures.curvedClosure[0].incoming);
});

test('Moving anchors preserves relative handles and moving handles preserves anchors', () => {
  const loop = toggleCurve(fixtures.rectangle, 0);
  assert.deepEqual(loop[0].outgoing, { x: 1 / 3, z: 0 });
  assert.deepEqual(loop[1].incoming, { x: -1 / 3, z: 0 });
  const moved = moveControl(loop, 0, 'anchor', { x: -0.4, z: -0.3 });
  assert.deepEqual(moved[0].outgoing, loop[0].outgoing);
  const edited = moveControl(moved, 0, 'outgoing', { x: 0.2, z: 0.1 });
  assert.deepEqual(edited[0], { x: -0.4, z: -0.3, outgoing: { x: 0.2, z: 0.1 } });
  assert.deepEqual(toggleCurve(loop, 0), fixtures.rectangle);
});

test('Table preserves its seam and four inward scallops at measured and widened sizes', () => {
  for (const inches of [28, 30]) {
    const width = inches === 28 ? table.width : 0.762;
    const sample = sampleOutline({ ...table, width });
    const x = inches * 0.0254 / 2, z = 50 * 0.0254 / 2;
    const near = (value, target) => assert.ok(Math.abs(value - target) < 1e-6, value + ' vs ' + target);
    near(sample.bounds.min.x, -x);
    near(sample.bounds.max.x, x);
    near(sample.bounds.min.z, -z);
    near(sample.bounds.max.z, z);
    near(sample.points[0].x, x);
    near(sample.points[0].z, -0.2794);
    assert.ok(sample.signedArea > 0);
    // At t=0.5 the two interior controls contribute 3/4 of their shared inset.
    for (const [edge, axis, expected] of [[0, 'x', x * 0.925], [4, 'z', z * 0.9625],
      [8, 'x', -x * 0.925], [12, 'z', -z * 0.9625]]) {
      const middle = sample.points.find(p => p.edge === edge && p.t === 0.5);
      near(middle[axis], expected);
    }
  }
});

test('Changing one scallop preserves all other edges and survives an authored JSON round trip', () => {
  const before = sampleOutline(table);
  const outline = moveControl(table.outline, 0, 'outgoing', { x: -0.09, z: 0.12 });
  const edited = { ...table, outline };
  const after = sampleOutline(edited);
  assert.ok(after.signedArea < before.signedArea);
  assert.deepEqual(after.bounds, before.bounds);
  const otherEdges = sample => sample.points.filter(p => p.edge !== 0).map(({ edge, x, z }) => [edge, x, z]);
  assert.deepEqual(otherEdges(after), otherEdges(before));
  assert.deepEqual(sampleOutline(JSON.parse(JSON.stringify(edited))), after);
  assert.deepEqual(sampleOutline(table), before);
});
