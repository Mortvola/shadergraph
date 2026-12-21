import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const baseline = read(new URL('./rendering-r5.0.json', import.meta.url));
const reference = read(new URL('./rendering-r4.6.json', import.meta.url));
const report = argv[2] ? read(argv[2]) : baseline;
assert.deepEqual(report, baseline);
const { room, assembly, furniture, top, feet, topParts, views } = report;
assert.equal(room.placements, 1205);
assert.equal(room.batches, 251);
assert.equal(assembly.placements - furniture.placements, 13);
assert.equal(Object.values(topParts).reduce((n, count) => n + count, 0), top.placements);
assert.deepEqual(feet, [0, 0, 0, 0]);
assert.deepEqual(furniture.bounds, { min: [-0.3556, 0, -0.635], max: [0.3556, 0.4572, 0.635] });
assert.deepEqual(top.bounds.max, furniture.bounds.max);
assert.equal(views.length, 3);
for (const [i, view] of views.entries()) {
  assert.equal(view.hash, reference.hashes['manual-' + (i + 1)]);
  assert.deepEqual(view.present, reference.resources.legacy);
  assert.deepEqual([view.withoutTop.draws, view.withoutFurniture.draws, view.hidden.draws], [250, 235, 232]);
}
console.table(Object.entries({ room, assembly, furniture, top }).map(([scope, data]) => {
  const { shapes, placements, surfaces, batches, triangles, uniqueTriangles, bufferBytes } = data;
  assert.equal(Object.values(shapes).reduce((n, count) => n + count, 0), placements);
  assert(surfaces <= batches && batches <= placements && uniqueTriangles <= triangles && bufferBytes > 0);
  return { scope, placements, surfaces, batches, triangles, uniqueTriangles, bufferBytes };
}));
