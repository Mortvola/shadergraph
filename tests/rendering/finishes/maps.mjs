/* global document */
// Deterministic, independent color and data maps for one square panel.
export function walnutMaps() {
  const size = 1024;
  let seed = 154;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const noise = Float32Array.from({ length: 4096 }, () => random() - 0.5);
  function band(t) {
    const i = Math.floor(t);
    return noise[i & 4095] * (1 - (t - i)) + noise[(i + 1) & 4095] * (t - i);
  }
  const maps = {};
  function image(name, fill) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x;
      pixels.data.set(fill(x, y, i), 4 * i);
      pixels.data[4 * i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    maps[name] = canvas;
    return ctx;
  }
  const height = new Float32Array(size * size);
  image('veneer', (x, y, i) => {
    // Bookmatched leaves with sweeping growth rings, pores and fine longitudinal fibers.
    const u = Math.abs(x - 511.5);
    const p = u + 19 * Math.sin(y / 210 + u / 84) + 4 * Math.sin(y / 67 + u / 39);
    const r = Math.hypot(p - 161, (y - 603) * 0.34) + 2 * Math.sin(p / 12 + y / 80);
    const fiber = band(p * 0.54 + 0.6 * Math.sin(y / 32)) + 0.52 * band(1.4 * p);
    const ring = band(r / 11) + 0.5 * band(r / 4) + 0.21 * Math.sin(r * 0.32);
    const pores = Math.max(0, fiber - 0.19) * (0.4 + random());
    const gain = 1 + 0.38 * ring + 0.28 * band(p / 33) - 0.52 * pores + 0.07 * (random() - 0.5);
    height[i] = 0.12 * ring + 0.28 * fiber - 0.56 * pores;
    return [146 * gain, 81 * gain ** 1.25, 44 * gain ** 1.38];
  });
  image('relief', (x, y, i) => [
    128 + 144 * (height[i - Number(x > 0)] - height[i + Number(x < size - 1)]),
    128 + 144 * (height[i + (y < size - 1 ? size : 0)] - height[i - (y > 0 ? size : 0)]), 255,
  ]);
  const ctx = image('detail', (x, y) => {
    const u = x - 511.5, v = y - 511.5;
    const d = Math.max(Math.abs(u), Math.abs(v));
    const r = Math.hypot(u, v);
    const phase = Math.atan2(v, u) * 8 / Math.PI;
    const a = (phase - Math.round(phase)) * Math.PI / 8;
    const length = Math.round(phase) % 2 ? 221 : 330;
    const inside = r * (Math.cos(a) / length + Math.abs(Math.sin(a)) / 44) < 1;
    let rose = inside ? (a < 0 ? 0.95 : 0.43) : 0;
    if (Math.abs(r - 253) < 3 || Math.abs(r - 266) < 1.6) rose = 0.82;
    if (r < 35) rose = r < 23 ? 1 : 0;
    const corner = Math.abs(Math.abs(u) - 353) + Math.abs(Math.abs(v) - 353);
    if (corner < 44) rose = corner < 18 || corner > 37 ? 0.95 : 0;
    const along = Math.min(Math.abs(u), Math.abs(v));
    const dentil = Math.abs(d - 432) + Math.abs(along % 32 - 16) * 0.72 < 9;
    const edge = Math.abs(d - 414) < 3 || Math.abs(d - 450) < 4 || Math.abs(d - 465) < 1.5 || dentil;
    return [255 * rose, edge ? 246 : 0, 0];
  });
  // Add wear only to blue, preserving both inlay channels at crossings.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 115; i++) {
    const x = random() * size, y = random() * size;
    ctx.strokeStyle = 'rgba(0,0,255,' + (0.2 + 0.75 * random()) + ')';
    ctx.lineWidth = 0.6 + random() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 105 * random(), y + 75 * random() - 38);
    ctx.stroke();
  }
  return maps;
}
