import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultExtrusionDefinition, planExtrusion } from '../../src/Renderer/Drawables/Shapes/ExtrusionDefinition.ts';
import {
  decodeSection, defaultSweepDefinition, planSweep, sweepFromExtrusion,
} from '../../src/Renderer/Drawables/Shapes/SweepDefinition.ts';
import table from './table-outline.json' with { type: 'json' };
import section from './table-section.json' with { type: 'json' };

const rim = { ...defaultSweepDefinition, ...table, section, height: 0.04072, trimRepeats: 96 };

test('Moulding follows a single outline edit through every crease, ring and cap', () => {
  const original = planSweep(rim);
  const outline = table.outline.map((p, i) => i < 2 ? { x: p.x, z: p.z } : p);
  const edited = planSweep({ ...rim, outline });
  assert.ok(edited.points.length < original.points.length);
  for (const plan of [original, edited]) {
    assert.equal(plan.rows.length, 15);
    assert.equal(plan.topFaces.length, plan.points.length - 2);
    assert.equal(plan.bottomFaces.length, plan.points.length - 2);
    for (const [i, row] of plan.rows.entries()) {
      assert.ok(Math.abs(Math.hypot(row.horizontal, row.vertical) - 1) < 1e-8);
      if (row.split) {
        const before = plan.rows[i - 1];
        assert.equal(before.inset, row.inset);
        assert.equal(before.v, row.v);
        assert.equal(before.y, row.y);
        assert.notEqual(before.vertical, row.vertical);
      } else if (i) {
        assert.ok(row.v > plan.rows[i - 1].v && row.y > plan.rows[i - 1].y);
      }
    }
    assert.equal(plan.u(0), 0);
    assert.equal(plan.u(plan.perimeter), 96);
    for (const p of plan.points) {
      assert.ok(Math.abs(plan.u(p.distance) / 96 - p.distance / plan.perimeter) < 1e-12);
    }
  }
  const midpoint = original.points.findIndex(p => p.edge === 0 && p.t === 0.5);
  for (const row of original.rows) {
    assert.ok(original.position(midpoint, row.inset).x < edited.position(0, row.inset).x);
  }
  assert.ok(Object.isFrozen(original.definition.section[2]));
  assert.notEqual(original.definition.section[2], section[2]);
  assert.deepEqual(planSweep(JSON.parse(JSON.stringify(rim))).definition, original.definition);
});

test('Converting a bevel preserves ring positions, open ends and physical side UVs', () => {
  for (const capTop of [true, false]) {
    const source = { ...defaultExtrusionDefinition, ...table, capTop, bevelRadius: 0.004, height: 0.04 };
    const extrusion = planExtrusion(source);
    const sweep = planSweep(sweepFromExtrusion(source));
    assert.equal(sweep.u(sweep.perimeter), extrusion.perimeter);
    assert.equal(sweep.topFaces.length, capTop ? extrusion.triangles.length : 0);
    assert.deepEqual(sweep.rows.map(r => [r.y, r.inset]), extrusion.rows.map(r => [r.y, r.inset]));
  }
});

test('Section and offset limits reject collapsed, folded and excessively sharp joins', () => {
  const [first] = section;
  const last = section.at(-1);
  for (const invalid of [[], [first], [last, first], Array(257).fill(first), [first, first, last],
    [first, { ...last, inset: -1 }], [first, { ...last, sharp: 1 }], [first, { ...last, other: 1 }]]) {
    assert.throws(() => decodeSection(invalid), RangeError);
  }
  for (const trimRepeats of [-1, 0.1, 4097, Infinity]) assert.throws(() => planSweep({ ...rim, trimRepeats }));
  assert.throws(() => planSweep({ ...rim, section: [first, { ...first, level: 1e-50 }, last] }), /precision/);
  const outline = [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 0.01 }];
  assert.throws(() => planSweep({ ...rim, outline }), /sharp/);
  const neck = [[0, 0], [1, 0], [1, 0.495], [2, 0.495], [2, 0], [3, 0],
    [3, 1], [2, 1], [2, 0.505], [1, 0.505], [1, 1], [0, 1]].map(([x, z]) => ({ x, z }));
  assert.throws(() => planSweep({ ...rim, outline: neck, depth: 1, capTop: false, capBottom: false }), /offset|inset/i);
});

test('Directional checker and centered inlay stay registered across size, profile and seam edits', () => {
  const mapping = { capRotation: 90, capScaleU: 2, capScaleV: 4, capOffsetU: 0.5, capOffsetV: 0.5 };
  const extrusion = { ...defaultExtrusionDefinition, ...mapping };
  for (const plan of [planExtrusion(extrusion), planSweep(sweepFromExtrusion(extrusion)),
    planSweep({ ...rim, ...mapping }), planSweep({ ...rim, ...mapping, width: 1,
      outline: [...rim.outline.slice(1), rim.outline[0]] })]) {
    assert.deepEqual(plan.capUV(0, 0), [0.5, 0.5]);
    assert.deepEqual(plan.capUV(0, 0.25), [1, 0.5]);
    assert.deepEqual(plan.capUV(0.125, 0), [0.5, 0]);
    assert.deepEqual(plan.edgeUV(1, 0.25), [1, 0.25]);
  }
});

test('Trim phase and direction follow the unfolded strip independently of the caps', () => {
  const plan = planSweep({ ...rim, edgeScaleV: 2, edgeRotation: 90, edgeOffsetU: 0.125, edgeOffsetV: -0.25 });
  assert.deepEqual(plan.edgeUV(0, 0.25), [0.375, -0.25]);
  assert.deepEqual(plan.edgeUV(plan.u(plan.perimeter), 0.25), [0.375, -192.25]);
  assert.deepEqual(plan.capUV(0.25, -0.125), [0.25, -0.125]);
  const open = { ...rim, capBottom: false, capTop: false };
  assert.deepEqual(planSweep({ ...open, capScaleU: 3, edgeRotation: 360 }).definition, planSweep(open).definition);
  for (const bad of [{ capScaleU: 0 }, { edgeScaleU: -1 }, { edgeOffsetV: Infinity },
    { edgeScaleU: 1e38 }, { capRotation: NaN }]) assert.throws(() => planSweep({ ...rim, ...bad }), RangeError);
});
