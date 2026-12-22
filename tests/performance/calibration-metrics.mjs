// Rectangles are [left, top, width, height] on separate 420 × 315 inspection grids.
// Each pair is [render, photograph]. The alternate highlight shot has its own crop.
export const regions = [
  { photo: 6756, patches: {
    wall: [[59,32,40,49],[71,28,35,43]],
    piano: [[146,151,21,20],[141,152,22,20]],
    score: [[182,97,30,16],[176,94,30,18]],
    sofa: [[342,129,24,18],[353,133,23,16]],
    floor: [[144,224,27,31],[137,231,26,30]],
  } },
  { photo: 6757, patches: {
    wall: [[85,81,30,10],[81,81,28,10]],
    map: [[93,119,11,27],[86,111,10,27]],
    stand: [[134,125,13,11],[132,119,12,14]],
    drawer: [[162,246,26,8],[151,237,25,8]],
    partition: [[218,38,30,38],[211,24,17,46]],
  } },
  { photo: 6763, patches: {
    mirrorWall: [[378,12,32,48],[379,20,31,49]],
    door: [[260,38,14,30],[251,33,15,31]],
    blinds: [[37,24,94,57],[38,17,92,60]],
    bench: [[181,269,27,15],[140,271,28,15]],
    underTable: [[287,254,29,17],[276,261,23,14]],
    sofaHighlights: [[83,122,64,27],[89,122,63,26]],
    tableHighlights: [[261,186,46,23],[242,200,50,22]],
  } },
  { photo: 6762, patches: {
    tableHighlights: [[261,186,46,23],[292,254,53,30]],
    sofaHighlights: [[83,122,64,27],[98,137,61,23]],
  } },
];

export const round = x => +x.toFixed(6);
const decode = Array.from({ length: 256 }, (_,i) => {
  const v = i/255;
  return v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4;
});
const luminance = ([r,g,b]) => 0.228975*r + 0.691739*g + 0.079286*b;
export const cutoff = 0.01;
export const highlight = 0.5;

export function measure(display, linear, width, [x,y,w,h]) {
  if (w <= 0 || h <= 0 || x < 0 || y < 0 || x+w > width || (y+h)*width*4 > display.length) {
    throw new Error('Invalid patch');
  }
  const sum = [0,0,0], low = [Infinity,Infinity,Infinity], high = [-Infinity,-Infinity,-Infinity];
  const rgb = [0,0,0];
  let white = 0, black = 0, bright = 0;
  const count = w*h;
  for (let j=y; j<y+h; j++) for (let i=x; i<x+w; i++) {
    const p = 4*(j*width+i);
    const pixel = [decode[display[p]],decode[display[p+1]],decode[display[p+2]]];
    white += Number(pixel.includes(1));
    black += Number(pixel.includes(0));
    bright += Number(luminance(pixel) >= highlight);
    for (let c=0; c<3; c++) {
      rgb[c] += pixel[c];
      if (!linear) continue;
      const v = linear[p+c];
      if (!Number.isFinite(v)) throw new Error('Nonfinite radiance');
      sum[c] += v;
      low[c] = Math.min(low[c],v);
      high[c] = Math.max(high[c],v);
    }
  }
  const mean = values => values.map(v => round(v/count));
  const p3 = mean(rgb);
  const Y = round(luminance(p3));
  const ratios = Y >= cutoff && p3[1] >= cutoff;
  return {
    ...(linear && { scene: mean(sum), min: low.map(round), max: high.map(round) }),
    p3, Y, rg: ratios ? round(p3[0]/p3[1]) : null, bg: ratios ? round(p3[2]/p3[1]) : null,
    black: round(black/count), white: round(white/count), bright: round(bright/count),
  };
}

export function sampleRegions(display, linear, patches) {
  return Object.fromEntries(Object.entries(patches).map(([name,pair]) => {
    const [x,y,w,h] = pair[linear ? 0 : 1].map(v => Math.round(v*1400/420));
    const sample = d => measure(display,linear,1400,[x-d,y-d,w+2*d,h+2*d]);
    const center = sample(0), variants = [sample(-2),sample(2)];
    const spread = {};
    for (const key of Object.keys(tolerances)) {
      spread[key] = [center,...variants].some(m => m[key] === null) ? null
        : round(Math.max(...variants.map(m => Math.abs(m[key]-center[key]))));
    }
    return [name,{ ...center, spread }];
  }));
}

// Absolute comparison floors in display-linear units, ratios and fractions.
// Boundary sensitivity can widen a threshold, never narrow it.
export const tolerances = { Y: 0.005, rg: 0.03, bg: 0.03, black: 0.005, white: 0.005, bright: 0.01 };

export function compare(a,b) {
  return Object.fromEntries(Object.entries(tolerances).map(([key,floor]) => {
    if (a.spread[key] === null || b.spread[key] === null) return [key,null];
    const delta = round(b[key]-a[key]);
    const limit = round(Math.max(floor,a.spread[key]+b.spread[key]));
    return [key,{ delta, limit, changed: Math.abs(delta) > limit }];
  }));
}
