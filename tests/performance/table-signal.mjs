import { regions } from './calibration-metrics.mjs';

// Reproject the fixed tabletop patch using its measured world height.
// The camera translates along its right vector with no rotation. Subtract
// the matched probe-off pixels to isolate the reflected contribution.
export function tableSignal(linear,{ pose,lens },dx) {
  const [x,y,w,h] = regions[2].patches.tableHighlights[0].map(v => Math.round(v*1400/420));
  const focal = 525/Math.tan(lens.fieldOfView*Math.PI/360);
  const output = [];
  for (let j=y; j<y+h; j++) for (let i=x; i<x+w; i++) {
    const dy = ((i+0.5-700)*pose[1]+(525-j-0.5)*pose[5])/focal-pose[9];
    const depth = (0.4572-(pose[13]-dx*pose[1]))/dy;
    const u = i-focal*dx/depth;
    const p = (1400*j+Math.floor(u))*4;
    const Y = k => 0.2126*linear[k]+0.7152*linear[k+1]+0.0722*linear[k+2];
    output.push(Y(p)+(u-Math.floor(u))*(Y(p+4)-Y(p)));
  }
  return output;
}
