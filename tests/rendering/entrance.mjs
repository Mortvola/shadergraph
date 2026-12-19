/* global GPUBufferUsage, GPUMapMode, window, document, performance */
import { mat4, vec4 } from 'wgpu-matrix';
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { createViewport, names, room, waitForMeshes } from '../performance/room-fixture.mjs';
import { createMirror } from './planar-pass.mjs';

function footprint(view, model) {
  const project = point => {
    const [x, y, , w] = vec4.transformMat4(point, view.viewProjection);
    check(w > 0, 'Mirror behind camera');
    return [(1 + x / w) * view.width / 2, (1 - y / w) * view.height / 2];
  };
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
    project(vec4.transformMat4([x / 2, y / 2, 0.5, 1], model)));
  const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  check(left > 0 && right < view.width && top > 0 && bottom < view.height, 'Expected full mirror face');
  let area = 0;
  const edges = corners.map(([x, y], i) => {
    const [u, v] = corners[(i + 1) % 4];
    area += x * v - u * y;
    return (a, b) => ((a - x) * (v - y) - (b - y) * (u - x)) / Math.hypot(u - x, v - y);
  });
  return { project, eye: view.cameraToWorld, right, top, width: right - left, height: bottom - top,
    area: Math.abs(area / 2),
    inside: (x, y) => edges.every(edge => edge(x, y) >= -0.01) };
}

function compare(fixed, live, face) {
  let changed = 0;
  for (let i = 0; i < fixed.data.length; i += 4) {
    if (fixed.data[i] === live.data[i] && fixed.data[i + 1] === live.data[i + 1]
      && fixed.data[i + 2] === live.data[i + 2]) continue;
    const x = i / 4 % fixed.width + 0.5, y = Math.floor(i / 4 / fixed.width) + 0.5;
    check(face.inside(x, y), 'Changed pixel outside insert at ' + x + ',' + y);
    changed++;
  }
  check(changed > face.area * 0.9, 'Incomplete mirror composite ' + changed / face.area);
  return changed;
}

// Test-only readback. Reflect the actual visible world points across the measured
// wall plane independently of the camera basis and oblique projection code.
async function inspect(mirror, face, planeZ, landmarks) {
  const { device } = gpu;
  const { positions, camera } = mirror;
  const { width, height } = positions;
  const bytesPerRow = width * 16;
  const buffer = device.createBuffer({ size: height * bytesPerRow,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: positions }, { buffer, bytesPerRow }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const pixels = new Float32Array(buffer.getMappedRange());
    const point = vec4.create(), local = vec4.create();
    let maxError = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const u = face.right - (x + 0.5) * face.width / width;
      const v = face.top + (y + 0.5) * face.height / height;
      if (!face.inside(u, v)) continue;
      const i = (y * width + x) * 4;
      if (pixels[i + 2] === 0) continue;
      vec4.set(pixels[i], pixels[i + 1], pixels[i + 2], 1, point);
      vec4.transformMat4(point, camera.cameraToWorld, point);
      check(point[2] < planeZ, 'Wall behind mirror leaked into reflection');
      for (const mark of landmarks) {
        vec4.transformMat4(point, mark.inverse, local);
        if (Math.max(Math.abs(local[0]), Math.abs(local[1]), Math.abs(local[2])) > 0.501) continue;
        mark.samples++;
        mark.distance = Math.min(mark.distance, Math.hypot(u - mark.x, v - mark.y));
      }
      point[2] = 2 * planeZ - point[2];
      const [a, b] = face.project(point);
      maxError = Math.max(maxError, Math.hypot(a - u, b - v));
    }
    check(maxError < 0.1, 'Reprojection error ' + maxError);
    return maxError;
  } finally {
    buffer.destroy();
  }
}

function landmark(node, face, planeZ, y) {
  const model = node.renderNode.transform;
  const point = vec4.transformMat4([0, y, 0.5, 1], model);
  point[2] = 2 * planeZ - point[2];
  const [x, screenY] = face.project(point);
  // A feature baked into the insert would have a constant intersection.
  const t = (planeZ - face.eye[14]) / (point[2] - face.eye[14]);
  const mirrorX = face.eye[12] + t * (point[0] - face.eye[12]);
  return { inverse: mat4.inverse(model), x, y: screenY, mirrorX, samples: 0, distance: Infinity };
}

window.entrance = async () => {
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  device.pushErrorScope('validation');
  const start = performance.now();
  const study = await room(renderer, 19, 258, 1205);
  const copy = document.createElement('canvas');
  const width = copy.width = canvas.width;
  const height = copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const images = {};
  let mirror;
  const draw = async key => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    if (key) {
      ctx.drawImage(canvas, 0, 0);
      images[key] = copy.toDataURL();
    }
    await device.queue.onSubmittedWorkDone();
  };
  try {
    await waitForMeshes(study.nodes, start);
    while (!renderer.environment.binding) {
      check(performance.now() - start < 30000, 'Missing panorama');
      await new Promise(resolve => window.setTimeout(resolve, 10));
    }
    check(study.scene.environmentRuntime.intensity === 0, 'Expected nighttime study');
    await draw();
    const find = id => study.nodes.find(n => n.sceneObject.id === id);
    const insert = find(224055);
    check(insert?.parent.sceneObject.name.get() === 'Entry mirror' &&
      insert.sceneObject.name.get() === 'Reflection from IMG 6761' && insert.cubeRuntime.materialId === 503,
    'Unexpected mirror placement');
    const model = insert.renderNode.transform;
    const center = vec4.transformMat4([0, 0, 0.5, 1], model);
    check(center.every((v, i) => Math.abs(v - [1.0272, 1.641, 3.0767, 1][i]) < 1e-5) &&
      Math.abs(model[0] + 0.657) < 1e-5 && Math.abs(model[5] - 0.821) < 1e-5 &&
      Math.abs(model[10] + 0.006) < 1e-5, 'Unexpected world transform ' + model);
    const casing = find(223978), plate = find(224044);
    check(casing?.sceneObject.name.get() === 'Door casing' && plate?.sceneObject.name.get() === 'Switch plate',
      'Missing registration targets');
    const views = {};
    const hidden = [];
    const steps = [-3, -2, -1, 0, 1, 2, 3, 'near'];
    const controls = new Map();
    const sheet = document.createElement('canvas');
    sheet.width = 3 * 330;
    sheet.height = 3 * 260;
    const grid = sheet.getContext('2d');
    for (const [row, size] of [0, 192, 96].entries()) {
      if (size) mirror = await createMirror(renderer, insert, size, size * 5 / 4);
      for (const name of names.slice(0, 2)) {
        study.select(name);
        await draw();
        if (size) {
          check(!mirror.captures && !mirror.reason, 'Hidden mirror ' + mirror.reason);
          hidden.push({ name, size, captures: mirror.captures });
        }
      }
      study.select(names[2]);
      const pose = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
      const { translate: [x, y, z], rotate } = study.cameras[2];
      try {
        for (const step of steps) {
          const near = step === 'near';
          check(pose.update(near ? [1.0272, 1.644, 1.9] : [x + step * 0.06, y, z],
            near ? [0, Math.PI, 0] : rotate), 'Lost preview');
          const before = mirror?.captures;
          const key = (size || 'fixed') + '_' + step;
          await draw(key);
          const col = [-3, 0, 3].indexOf(step);
          if (col >= 0) grid.drawImage(copy, 990, 0, 330, 260, col * 330, row * 260, 330, 260);
          const frame = ctx.getImageData(0, 0, width, height);
          if (!size) {
            controls.set(step, frame);
            continue;
          }
          check(mirror.captures === before + 1, 'Capture skipped ' + mirror.reason);
          const face = footprint(renderer.sceneView, model);
          const changed = compare(controls.get(step), frame, face);
          const marks = near ? [] : [landmark(casing, face, center[2], 0.22),
            landmark(plate, face, center[2], 0.25)];
          const error = await inspect(mirror, face, center[2], marks);
          const result = views[key] = { changed, width: Math.ceil(face.width), height: Math.ceil(face.height),
            area: Math.round(face.area), error };
          for (const [i, mark] of marks.entries()) {
            check(mark.samples && mark.distance < (size === 192 ? 2 : 3),
              key + ' missing landmark ' + i + ' distance ' + mark.distance);
            const name = i ? 'plate' : 'casing';
            const { x, y, mirrorX, samples, distance } = mark;
            if (step > -3) {
              const previous = views[size + '_' + (step - 1)][name];
              check(x > previous.x && mirrorX > previous.mirrorX, 'Missing parallax ' + name);
            }
            result[name] = { x, y, mirrorX, samples, distance };
          }
        }
      } finally {
        pose.release();
        mirror?.dispose();
        mirror = undefined;
      }
    }
    const saved = views['192_0'];
    check(saved.width === 175 && saved.height === 222 && Math.abs(saved.area - 31039) <= 1,
      'Saved framing differs from the archived camera');
    images.comparison = sheet.toDataURL();
    await draw('restored');
    check(images.restored === images.fixed_0, 'Control changed after disposal');
    delete images.restored;
    const error = await device.popErrorScope();
    check(!error, error?.message);
    window.framesForReview = images;
    return { keys: Object.keys(images), views, hidden, width, height, center: [...center] };
  } finally {
    mirror?.dispose();
    study.dispose();
    renderer.clearCanvas(canvas);
  }
};
