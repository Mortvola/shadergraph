import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { mkdir, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { omitFont, runBrowser } from '../../browser.mjs';
import { subjects } from './studio.mjs';

const capture = process.argv.includes('--capture');
const captureRotations = process.argv.includes('--capture-rotations');
const { rows, images, rotation } = await runBrowser('tests/rendering/showcase/visual.mjs',
  ({ evaluate }) => evaluate('window.verifyBevels(' + capture + ',' + captureRotations + ')'), [omitFont], 'es');
assert.equal(rows.length, subjects.length);
for (const row of rows) {
  assert.deepEqual(row.map(({ segments, vertices, triangles, bytes }) => [segments, vertices, triangles, bytes]), [
    [0, 24, 12, 1032], [1, 96, 44, 4104], [3, 200, 156, 8936], [6, 416, 444, 19304], [12, 1064, 1452, 51272],
  ]);
}
if (capture) {
  await mkdir('docs/mesh-comparisons', { recursive: true });
  for (const [index, name] of ['overview', 'corners'].entries()) {
    const prefix = 'data:image/webp;base64,';
    assert.ok(images[index].startsWith(prefix));
    const image = Buffer.from(images[index].slice(prefix.length), 'base64');
    await writeFile('docs/mesh-comparisons/' + name + '.webp', image);
  }
}
if (captureRotations) {
  const prefix = 'data:image/webp;base64,';
  assert.ok(rotation.startsWith(prefix));
  await mkdir('docs/mesh-comparisons', { recursive: true });
  await writeFile('docs/mesh-comparisons/rotations.webp', Buffer.from(rotation.slice(prefix.length), 'base64'));
}
console.log('WebGPU bevel comparisons passed', rows.map(row => row.map(sample => sample.changed)));
