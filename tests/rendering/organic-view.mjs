/* global document, requestAnimationFrame */
import { organicMesh, subjects, methods, baseBytes } from './organic.mjs';

const view = document.querySelector('#view'), diff = document.querySelector('#diff');
const indexed = document.querySelector('#indexed');
const width = 480, height = 252;
const colors = [[188, 134, 78], [67, 90, 112], [78, 130, 70]];
const rows = [];

function streams(mesh) {
  function read(key, Type) {
    const data = new ArrayBuffer(mesh.byteLength(key));
    mesh.copyTo(key, data);
    return new Type(data);
  }
  return { p: read('vertices', Float32Array), n: read('normals', Float32Array), ids: read('indices', Uint16Array) };
}

// Orthographic triangle rasterization of the same indexed buffers used by
// the WebGPU checks. Keep this comparison usable without a WebGPU device.
function project({ p, n, ids }, scale, c, s) {
  const pixels = new Float32Array(width * height);
  const depth = new Float32Array(pixels.length).fill(-Infinity);
  const points = Array.from({ length: p.length / 4 }, (_, i) => {
    const k = i * 4;
    return {
      x: width / 2 + p[k] * scale, y: height / 2 - (c * p[k + 1] - s * p[k + 2]) * scale,
      z: s * p[k + 1] + c * p[k + 2],
      light: -0.4 * n[k] + 0.65 * (c * n[k + 1] - s * n[k + 2]) + 0.63 * (s * n[k + 1] + c * n[k + 2]),
    };
  });
  for (let i = 0; i < ids.length; i += 3) {
    const a = points[ids[i]], b = points[ids[i + 1]], d = points[ids[i + 2]];
    const bx = b.x - a.x, by = b.y - a.y, dx = d.x - a.x, dy = d.y - a.y;
    const det = bx * dy - by * dx;
    if (det >= 0) continue;
    const left = Math.round(Math.min(a.x, b.x, d.x)), right = Math.round(Math.max(a.x, b.x, d.x));
    const top = Math.round(Math.min(a.y, b.y, d.y)), bottom = Math.round(Math.max(a.y, b.y, d.y));
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      const u = ((x + 0.5 - a.x) * dy - (y + 0.5 - a.y) * dx) / det;
      const v = ((y + 0.5 - a.y) * bx - (x + 0.5 - a.x) * by) / det;
      const w = 1 - u - v;
      if (Math.min(u, v, w) < 0) continue;
      const z = w * a.z + u * b.z + v * d.z;
      const index = y * width + x;
      if (z <= depth[index]) continue;
      depth[index] = z;
      pixels[index] = 0.37 + 0.76 * Math.max(0, w * a.light + u * b.light + v * d.light);
    }
  }
  return pixels;
}

function draw() {
  const angle = view.valueAsNumber * Math.PI / 180;
  document.querySelector('output').value = view.value + '°';
  for (const { panels, reference, color, scale } of rows) {
    const render = mesh => project(mesh, scale, Math.cos(angle), Math.sin(angle));
    const target = diff.checked && render(reference);
    for (const { mesh, ctx, article, method } of panels) {
      if (method === 'FBX' || method === 'Indexed') {
        article.hidden = indexed.checked !== (method === 'Indexed');
        if (article.hidden) continue;
      }
      const shaded = render(mesh);
      const image = ctx.createImageData(width, height);
      for (let i = 0; i < shaded.length; i++) {
        if (target && !!target[i] !== !!shaded[i]) {
          image.data.set(target[i] ? [23, 99, 189, 255] : [241, 86, 16, 255], i * 4);
        } else if (shaded[i]) {
          for (let j = 0; j < 3; j++) image.data[4 * i + j] = color[j] * shaded[i];
          image.data[4 * i + 3] = 255;
        }
      }
      ctx.putImageData(image, 0, 0);
    }
  }
}

for (const [i, subject] of subjects.entries()) {
  const heading = document.createElement('h2');
  heading.textContent = subject;
  const section = document.createElement('section');
  document.querySelector('#grid').append(heading, section);
  const reference = await organicMesh(subject, 'Reference');
  const panels = [];
  for (const method of [...methods, 'Indexed']) {
    const data = await organicMesh(subject, method);
    const article = document.createElement('article');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const caption = document.createElement('small');
    caption.textContent = data.indexCount / 3 + ' triangles · ' + (baseBytes(data) / 1024).toFixed(1) + ' KiB';
    article.append(method, canvas, caption);
    section.append(article);
    panels.push({ article, method, mesh: streams(data), ctx: canvas.getContext('2d') });
  }
  const scale = Math.min(width * 0.46 / reference.bounds.max[0], height * 0.45 /
    Math.hypot(...reference.bounds.max.slice(1)));
  rows.push({ panels, reference: streams(reference), scale, color: colors[i] });
}
let pending;
document.querySelector('nav').addEventListener('input', () => {
  pending ??= requestAnimationFrame(() => { pending = undefined; draw(); });
});
draw();
