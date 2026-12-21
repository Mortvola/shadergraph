/* global document */
// Sample a single height field every quarter millimetre. An orthographic
// rotation around X keeps each projected column independent of its neighbours.
const width = 640, depth = 160;
const tilt = document.querySelector('#tilt');
function relief(x, y) {
  const r = Math.hypot(x, y);
  const petal = 0.5 + 0.5 * Math.cos(8 * Math.atan2(y, x));
  const bell = (center, span) => Math.max(0, 1 - ((r - center) / span) ** 2) ** 2;
  return 3 * bell(0, 4) + 2.8 * bell(9, 6.5) * petal + 1.5 * bell(17, 1.7);
}

const columns = Array.from({ length: width }, (_, i) => {
  const x = (i % depth) / 4 - 20;
  return Array.from({ length: depth + 1 }, (_, j) => {
    const y = j / 4 - 20;
    const h = relief(x, y);
    const dx = 2 * (relief(x - 0.25, y) - relief(x + 0.25, y));
    const dy = 2 * (relief(x, y - 0.25) - relief(x, y + 0.25));
    const light = Math.max(0, (0.5 - 0.8 * dx - 0.3 * dy) / Math.hypot(dx, dy, 1));
    const grain = Math.sin(y * 4 + Math.sin(i / 60) + 0.7 * Math.sin(0.06 * i + y));
    return { y, h, shade: (0.36 + light) * (1 + grain * 0.08) };
  });
});

function draw() {
  const angle = Number(tilt.value) * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  document.querySelector('output').textContent = tilt.value + '°';
  for (const raised of [false, true]) {
    const ctx = document.querySelector(raised ? '#solid' : '#flat').getContext('2d');
    const image = ctx.createImageData(ctx.canvas.width, ctx.canvas.height);
    const project = p => Math.round(image.height / 2 + 8 * (c * p.y - (raised ? s * p.h : 0)));
    // Increasing Y is toward the viewer. Later spans cover the hidden ones.
    columns.forEach((column, x) => {
      let start = project(column[0]);
      for (let j = 1; j <= depth; j++) {
        const end = project(column[j]);
        for (let y = start; y < end; y++) {
          const offset = 4 * (y * image.width + 2 * x);
          const k = column[j].shade;
          image.data.set([173 * k, 104 * k, 55 * k, 255], offset);
          image.data.copyWithin(offset + 4, offset, offset + 4);
        }
        start = end;
      }
    });
    ctx.putImageData(image, 0, 0);
  }
}
tilt.addEventListener('input', draw);
draw();
