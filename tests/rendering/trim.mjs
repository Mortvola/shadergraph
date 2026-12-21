/* global document */
import { defaultSweepDefinition, planSweep } from '../../src/Renderer/Drawables/Shapes/SweepDefinition';
import table from './table-outline.json';
import section from './table-section.json';

const repeats = 96, steps = 16, sides = 8, visible = 3;
const { perimeter } = planSweep({
  ...defaultSweepDefinition, ...table, height: 0.04072, section, trimRepeats: repeats,
});
const pitch = 1000 * perimeter / repeats;
const triangles = 2 * repeats * steps * sides * 2;
const vertices = 2 * (repeats * steps + 1) * (sides + 1);
document.querySelector('#scale').textContent = 'Three of ' + repeats + ' repeats on the sampled table perimeter. '
  + 'Each repeat spans ' + pitch.toFixed(2) + ' mm. Both examples use the same front view.';
document.querySelector('#budget').textContent = 'At ' + steps + ' steps per turn and ' + sides + ' sides, the full '
  + 'perimeter would add ' + triangles.toLocaleString('en-US') + ' triangles and '
  + ((vertices * 40 + triangles * 6) / 1048576).toFixed(2) + ' MiB of base buffers, excluding corner refinement.';

// Straight-run proxy. Rotate the view around the trim axis and depth-sort the
// visible facets. Bake the same front projection into one repeating tile.
function strands(ctx, angle, turns) {
  const { width, height } = ctx.canvas;
  const scale = width / (turns * pitch);
  const faces = [];
  for (const phase of [0, Math.PI]) {
    const vertex = (i, j) => {
      const a = i * 2 * Math.PI / steps + phase + angle;
      const b = j * 2 * Math.PI / sides + angle;
      return [width * i / (turns * steps), height / 2 - scale * (Math.sin(a) + 0.96 * Math.sin(b)),
        Math.cos(a) + 0.96 * Math.cos(b)];
    };
    for (let i = 0; i < turns * steps; i++) {
      for (let j = 0; j < sides; j++) {
        const b = (j + 0.5) * 2 * Math.PI / sides + angle;
        if (Math.cos(b) < 0) continue;
        const points = [vertex(i, j), vertex(i + 1, j), vertex(i + 1, j + 1), vertex(i, j + 1)];
        const light = 0.4 + 0.6 * Math.max(0, Math.cos(b - 0.7));
        const color = (phase ? [231, 159, 77] : [255, 216, 145]).map(c => Math.round(c * light));
        faces.push({ points, color, z: points.reduce((z, p) => z + p[2], 0) });
      }
    }
  }
  for (const { points, color } of faces.sort((a, b) => a.z - b.z)) {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle = 'rgb(' + color.join(',') + ')';
    ctx.fill();
    ctx.stroke();
  }
}

const tile = document.createElement('canvas');
tile.width = 256;
tile.height = 64;
strands(tile.getContext('2d'), 0, 1);
const tilt = document.querySelector('#tilt');
function draw() {
  const angle = Number(tilt.value) * Math.PI / 180;
  document.querySelector('output').textContent = tilt.value + '°';
  for (const canvas of document.querySelectorAll('canvas')) {
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const h = width / visible * tile.height / tile.width * Math.cos(angle);
    if (canvas.id === 'solid') strands(ctx, angle, visible);
    else for (let i = 0; i < visible; i++) {
      ctx.drawImage(tile, i * width / visible, (height - h) / 2, width / visible, h);
    }
  }
}
tilt.oninput = draw;
draw();
