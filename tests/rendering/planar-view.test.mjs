import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mat4, vec4 } from 'wgpu-matrix';
import { mirrorView, reflection } from './planar-view.mjs';

function camera(ortho = false, x = 0) {
  const matrix = ortho ? mat4.ortho(-3, 3, -2, 2, 0.1, 100) : mat4.perspective(1, 1.5, 0.1, 100);
  const cameraToWorld = mat4.translation([x, 0, 4]);
  return { cameraToWorld, lens: { matrix, mode: ortho ? 'Orthographic' : 'Perspective' },
    viewProjection: mat4.multiply(matrix, mat4.inverse(cameraToWorld)) };
}
const insert = mat4.scaling([4, 3, 0.04]);
const near = (a, b) => assert(Math.abs(a - b) < 1e-5, a + ' vs ' + b);
for (const ortho of [false, true]) {
  test('Planar projection, winding and biased near clip, orthographic=' + ortho, () => {
    const main = camera(ortho, 0.35);
    const model = mat4.rotateY(mat4.scaling([-3, 2, 0.5]), 0.32);
    const { plane, cameraToWorld, projection, bounds } = mirrorView(main, model);
    const reflect = reflection(plane);
    const twice = mat4.multiply(reflect, mat4.multiply(reflect, main.cameraToWorld));
    twice.forEach((v, i) => near(v, main.cameraToWorld[i]));
    near(mat4.determinant(cameraToWorld), 1);
    const vp = mat4.multiply(projection, mat4.inverse(cameraToWorld));
    for (const x of [-0.4, 0, 0.4]) {
      const point = vec4.transformMat4([x, -0.2, 0.5, 1], model);
      vec4.transformMat4(point, reflect).forEach((v, i) => near(v, point[i]));
      const a = vec4.transformMat4(point, main.viewProjection);
      const b = vec4.transformMat4(point, vp);
      near((bounds.r - a[0] / a[3]) / (bounds.r - bounds.l), (1 + b[0] / b[3]) / 2);
      near((a[1] / a[3] - bounds.b) / (bounds.t - bounds.b), (1 + b[1] / b[3]) / 2);
      for (const distance of [-0.2, 0, 0.0005, 0.002, 0.5]) {
        const sample = point.map((v, i) => i === 3 ? v : v + distance * plane[i]);
        const q = vec4.transformMat4(sample, vp);
        assert.equal(q[2] >= 0 && q[2] <= q[3], distance > 0.001);
      }
    }
  });
}

test('Invisible, crossing, edge-on and partially clipped inserts', () => {
  const main = camera();
  for (const model of [mat4.scaling([0, 2, 1]), mat4.rotationY(Math.PI), mat4.rotationY(Math.PI / 2),
    mat4.translation([20, 0, 0]), mat4.translation([0, 0, 5]), mat4.translation([0, 0, 3.5])]) {
    assert.equal(mirrorView(main, model), undefined);
  }
  near(mirrorView(camera(false, 3), insert).bounds.l, -1);
  const crossing = mat4.rotateY(mat4.translation([0.1, 0, 3.7]), -0.9);
  const view = mirrorView(main, mat4.scale(crossing, [2, 1, 0.02]));
  assert(view && view.projection.every(Number.isFinite));
});
