import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultExtrusionDefinition, planExtrusion } from '../../src/Renderer/Drawables/Shapes/ExtrusionDefinition.ts';
import table from './table-outline.json' with { type: 'json' };

const plan = changes => planExtrusion({ ...defaultExtrusionDefinition, ...changes });

test('One open end keeps the outer perimeter and bevels only the capped end', () => {
  for (const capTop of [true, false]) {
    const { rows, triangles, ends } = plan({ capTop, capBottom: !capTop, bevelRadius: 0.1 });
    assert.equal(ends, 1);
    assert.equal(triangles.length, 2);
    assert.equal(rows.length, 5);
    assert.equal(rows[0].y, 0);
    assert.equal(rows.at(-1).y, 1);
    assert.equal(rows[0].inset, capTop ? 0 : 0.1);
    assert.equal(rows.at(-1).inset, capTop ? 0.1 : 0);
    assert.ok(rows.every((row, i) => !i || row.v > rows[i - 1].v));
  }
  const open = plan({ capTop: false, capBottom: false, bevelRadius: 10 });
  assert.equal(open.definition.bevelRadius, 0);
  assert.equal(open.rows.length, 2);
  assert.equal(open.triangles.length, 0);
});

test('Splitting a straight edge keeps both boundary segments on each cap', () => {
  const outline = [...defaultExtrusionDefinition.outline];
  outline.splice(1, 0, { x: 0, z: -0.5 });
  const { triangles } = plan({ outline, bevelRadius: 0.1 });
  assert.equal(triangles.length, 3);
  for (let i = 0; i < outline.length; i++) {
    assert.equal(triangles.filter(face => face.includes(i) && face.includes((i + 1) % outline.length)).length, 1);
  }
});

test('Table width changes preserve the physical bevel and immutable outline', () => {
  for (const width of [0.7112, 0.762]) {
    const { points, position, definition, triangles } = plan({ ...table, width, height: 0.04072, bevelRadius: 0.005 });
    assert.equal(triangles.length, points.length - 2);
    const side = points.findIndex(p => p.edge === 2);
    assert.ok(Math.abs(position(side, 0.005).x - (width / 2 - 0.005)) < 1e-6);
    assert.ok(Object.isFrozen(definition.outline[0].outgoing));
    assert.notEqual(definition.outline[0], table.outline[0]);
  }
});

test('An inward offset cannot cross a narrow neck between concavities', () => {
  const outline = [[0, 0], [1, 0], [1, 0.45], [2, 0.45], [2, 0], [3, 0],
    [3, 1], [2, 1], [2, 0.55], [1, 0.55], [1, 1], [0, 1]].map(([x, z]) => ({ x, z }));
  assert.doesNotThrow(() => plan({ outline, bevelRadius: 0.04 }));
  assert.throws(() => plan({ outline, bevelRadius: 0.06 }), /bevel/i);
});
