// Original 1400x1050 Output pixels. These rectangles are inspection patches,
// not semantic masks. Use the full-frame difference for other camera poses.
export const regions = {
  0: { piano: [460, 357, 375, 62], bench: [608, 568, 199, 34], leather: [1170, 440, 102, 62] },
  1: { tabletop: [600, 688, 80, 62] },
  2: { tabletop: [878, 651, 149, 58], leather: [414, 395, 126, 53], bench: [612, 782, 82, 59] },
};

export function difference(a, b, [x, y, width, height] = [0, 0, 1400, 1050]) {
  let changed = 0, strong = 0, peak = 0, energy = 0;
  for (let j = y; j < y + height; j++) {
    for (let i = (j * 1400 + x) * 4, end = i + width * 4; i < end; i += 4) {
      const delta = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      if (delta) changed++;
      if (delta >= 8) strong++;
      peak = Math.max(peak, delta);
      energy += delta;
    }
  }
  return { changed, strong, peak, mean: +(energy / (width * height)).toFixed(4) };
}

export function meanChannels(data, [x, y, w, h]) {
  const sum = [0, 0, 0];
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) {
      for (let c = 0; c < 3; c++) sum[c] += data[(1400 * j + i) * 4 + c];
    }
  }
  return sum.map(v => +(v / (w * h)).toFixed(5));
}
