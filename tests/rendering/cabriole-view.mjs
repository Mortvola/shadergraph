/* global document, queueMicrotask */
import { buildLeg, height, methods, stations, steps, sides } from './cabriole.mjs';

const form = document.querySelector('form');
const views = methods.map(method => {
  const article = document.createElement('article');
  article.innerHTML = '<h2>' + method + '</h2><canvas width="360" height="834"></canvas><small></small>';
  document.querySelector('section').append(article);
  return { method, ctx: article.querySelector('canvas').getContext('2d'), label: article.querySelector('small') };
});

function arrays(mesh) {
  function read(key, Type) {
    const buffer = new ArrayBuffer(mesh.byteLength(key));
    mesh.copyTo(key, buffer);
    return new Type(buffer);
  }
  return { positions: read('vertices', Float32Array), normals: read('normals', Float32Array),
    indices: read('indices', Uint16Array) };
}

// Orthographic projection of the generated triangles. Each side triangle
// spans two horizontal rows, so interpolate its two edges at each scanline.
function render({ ctx, label, mesh }, angle) {
  const { width, height: h } = ctx.canvas;
  const image = ctx.createImageData(width, h);
  const pixels = image.data;
  const scale = h / height;
  const c = Math.cos(angle), s = Math.sin(angle);
  const { positions, normals, indices } = mesh;
  const points = Array.from({ length: positions.length / 4 }, (_, i) => {
    const k = i * 4;
    const x = positions[k] * c + positions[k + 2] * s;
    const nx = normals[k] * c + normals[k + 2] * s;
    const nz = normals[k + 2] * c - normals[k] * s;
    return { x: width / 2 + scale * 1000 * x, y: h - scale * 1000 * positions[k + 1],
      light: -0.65 * nx + 0.35 * normals[k + 1] + 0.67 * nz };
  });
  const start = steps * 5 * (sides + 1);
  const knee = points.slice(start, start + sides).map(p => p.x);
  label.textContent = ((Math.max(...knee) - Math.min(...knee)) / scale).toFixed(1) + ' mm at knee';
  for (let i = 0; i < indices.length; i += 3) {
    let a = points[indices[i]], b = points[indices[i + 1]], d = points[indices[i + 2]];
    if (a.y === b.y) [a, b, d] = [d, a, b];
    if (a.y === d.y) [a, b, d] = [b, d, a];
    if ((b.x - d.x) * (b.y - a.y) >= 0) continue;
    if (b.x > d.x) [b, d] = [d, b];
    const end = Math.round(Math.max(a.y, b.y));
    for (let y = Math.round(Math.min(a.y, b.y)); y < end; y++) {
      const t = (y + 0.5 - a.y) / (b.y - a.y);
      const left = a.x + t * (b.x - a.x), right = a.x + t * (d.x - a.x);
      for (let x = Math.round(left); x < Math.round(right); x++) {
        const u = (x + 0.5 - left) / (right - left);
        const light = a.light * (1 - t) + t * (b.light * (1 - u) + d.light * u);
        const k = 0.35 + 0.75 * Math.max(0, light);
        const p = (y * width + x) * 4;
        pixels[p] = 177 * k;
        pixels[p + 1] = 98 * k;
        pixels[p + 2] = 49 * k;
        pixels[p + 3] = 255;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = '#62574599';
  ctx.beginPath();
  ctx.moveTo(0, points[start].y);
  ctx.lineTo(width, points[start].y);
  ctx.stroke();
}

function update(event) {
  const { view, offset, radius } = form.elements;
  for (const input of [view, offset, radius]) {
    input.previousElementSibling.value = input.value + (input === view ? '°' : ' mm');
  }
  const profile = stations.slice();
  profile[5] = [stations[5][0], offset.valueAsNumber, radius.valueAsNumber];
  for (const panel of views) {
    if (event?.target !== view) panel.mesh = arrays(buildLeg(panel.method, profile));
    render(panel, view.valueAsNumber * Math.PI / 180);
  }
}
form.addEventListener('input', update);
form.addEventListener('reset', () => queueMicrotask(update));
update();
