import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultOutlineDefinition, outlineEdge } from '../../src/Renderer/Drawables/Shapes/OutlineDefinition.ts';
import { sampleOutline } from '../../src/Renderer/Drawables/Shapes/sampleOutline.ts';
import fixtures from './outline-fixtures.json' with { type: 'json' };

const sample = (outline, options = {}) => sampleOutline({ ...defaultOutlineDefinition, outline, ...options });
const polygon = (...pairs) => pairs.map(([x, z]) => ({ x, z }));

test('both windings preserve knot zero and include the closing segment exactly once', () => {
  for (const [outline, sign] of [[fixtures.rectangle, 1], [fixtures.reversed, -1]]) {
    const result = sample(outline, { width: 2, depth: 4 });
    assert.equal(result.signedArea, sign * 8);
    assert.equal(result.perimeter, 12);
    assert.deepEqual(result.bounds, { min: { x: -1, z: -2 }, max: { x: 1, z: 2 } });
    const distances = sign > 0 ? [0, 2, 6, 8] : [0, 4, 6, 10];
    assert.deepEqual(result.points, outline.map(({ x, z }, edge) => ({
      x: 2 * x, z: 4 * z, edge, t: 0, distance: distances[edge],
    })));
    assert(Object.isFrozen(result) && Object.isFrozen(result.points) && result.points.every(Object.isFrozen));
    assert(Object.isFrozen(result.bounds) && Object.isFrozen(result.bounds.min) && Object.isFrozen(result.bounds.max));
  }
});

test('coarse tolerance still captures closing curvature and extrema away from the midpoint', () => {
  const closure = sample(fixtures.curvedClosure, { width: 2, depth: 4, tolerance: 1 });
  assert.equal(closure.bounds.min.x, -1.375);
  assert.equal(closure.points.at(-1).edge, 3);
  assert.equal(closure.points.at(-1).t, 0.5);
  const [a, b, ...rest] = fixtures.rectangle;
  const wave = [{ ...a, outgoing: { x: 0.25, z: 0.25 } }, { ...b, incoming: { x: -0.25, z: -0.25 } }, ...rest];
  const { points, bounds } = sample(wave, { tolerance: 1 });
  const extrema = points.filter(p => p.edge === 0 && p.t > 0);
  assert.equal(extrema.length, 2);
  for (const [i, p] of extrema.entries()) {
    const sign = i ? -1 : 1;
    assert(Math.abs(p.t - (3 - sign * Math.sqrt(3)) / 6) < 1e-14);
    assert.equal(p.z, Math.fround(-0.5 + sign * Math.sqrt(3) / 24));
  }
  assert.equal(bounds.min.z, extrema[1].z);
});

// Evaluate the source cubic directly in Bernstein form, independently of
// the recursive splitter. Compare to the finite chord for the same interval.
function chordError(controls, t, a, b) {
  const u = 1 - t;
  const weights = [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3];
  const at = axis => controls.reduce((sum, p, i) => sum + p[axis] * weights[i], 0);
  const x = at('x') - a.x, z = at('z') - a.z;
  const dx = b.x - a.x, dz = b.z - a.z;
  const k = Math.min(1, Math.max(0, (x * dx + z * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - k * dx, z - k * dz);
}

test('adaptive chords meet local metre tolerance after float32 conversion and reproduce distances', () => {
  for (const outline of [fixtures.scallop, fixtures.curvedClosure]) {
    const input = { ...defaultOutlineDefinition, outline, width: 0.7112, depth: 1.27 };
    const result = sampleOutline(input);
    assert.deepEqual(sampleOutline(JSON.parse(JSON.stringify(input))), result);
    const { points, perimeter } = result;
    assert(points.length > sample(outline, { ...input, tolerance: 0.01 }).points.length);
    assert(points.length < sample(outline, { ...input, width: 7.112, depth: 12.7 }).points.length);
    let distance = 0;
    for (const [i, a] of points.entries()) {
      const b = points[(i + 1) % points.length];
      assert.equal(a.distance, distance);
      assert.equal(a.x, Math.fround(a.x));
      assert.equal(a.z, Math.fround(a.z));
      distance += Math.hypot(b.x - a.x, b.z - a.z);
      assert(distance > a.distance);
      const controls = outlineEdge(input, a.edge);
      if (controls.length === 2) continue;
      const end = a.edge === b.edge ? b.t : 1;
      assert(end > a.t);
      for (let j = 0; j <= 32; j++) {
        assert(chordError(controls, a.t + (end - a.t) * j / 32, a, b) <= input.tolerance);
      }
    }
    assert.equal(perimeter, distance);
  }
});

test('reject crossings, touches, overlaps and collapsed segments, including the seam', () => {
  assert.throws(() => sample(fixtures.crossing), /edges 2 and 4 intersect/);
  assert.throws(() => sample(fixtures.float32Collapse), /edge 2 collapses/);
  assert.throws(() => sample([...fixtures.rectangle, fixtures.rectangle[0]]), /edge 5 collapses/);
  assert.throws(() => sample(polygon([0, 0], [1, 0], [2, 0])), /zero area/);
  assert.throws(() => sample(polygon([0, 0], [2, 0], [1, 0], [1, 1])), /overlap/);
  assert.throws(() => sample(polygon([0, 0], [2, 0], [2, 2], [1, 0], [0, 2])), /intersect or touch/);
  const [a, b, ...rest] = fixtures.rectangle;
  const notch = z => [{ ...a, outgoing: { x: 0.25, z } }, { ...b, incoming: { x: -0.25, z } }, ...rest];
  assert.throws(() => sample(notch(4 / 3)), /intersect or touch/);
  assert.throws(() => sample(notch(2)), /intersect or touch/);
  assert.doesNotThrow(() => sample(notch(1.33333)));
  assert.doesNotThrow(() => sample(polygon([0, 0], [1, 0], [2, 0], [1, 1])));
});

test('invalid dimensions, precision loss and work limits fail rather than returning a partial loop', () => {
  assert.throws(() => sample(fixtures.unpairedClosure), /edge 4/);
  assert.throws(() => sample(fixtures.rectangle, { tolerance: 0 }), /tolerance/);
  assert.throws(() => sample(fixtures.rectangle, { width: 1.1, tolerance: 1e-12 }), /float32/);
  assert.throws(() => sample(fixtures.scallop, { tolerance: 1e-12 }), /subdivision depth 12/);
  const repeated = Array.from({ length: 128 }, (_, i) => ({
    x: i / 128, z: 0,
    ...(i > 0 && { incoming: { x: -1 / 256, z: -0.25 } }),
    ...(i < 127 && { outgoing: { x: 1 / 256, z: -0.25 } }),
  }));
  repeated.push({ x: 1, z: 1 }, { x: 0, z: 1 });
  assert.throws(() => sample(repeated, { tolerance: 0.00001 }), /4096 segment limit/);
  assert.doesNotThrow(() => sample(repeated));
});

test('near-axis extrema do not introduce duplicate vertices in a 256-knot scalloped ring', () => {
  const outline = Array.from({ length: 256 }, (_, i) => {
    const angle = i * Math.PI / 128;
    const radial = scale => ({ x: scale * Math.cos(angle), z: scale * Math.sin(angle) });
    return { ...radial(1), incoming: radial(0.01), outgoing: radial(0.01) };
  });
  const { points } = sample(outline);
  assert.equal(points.filter(p => p.t === 0).length, 256);
  assert(points.every((p, i) => !i || p.distance > points[i - 1].distance));
});
