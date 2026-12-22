import { normalize, type Snapshot } from './Snapshot';
import { stride, type Vec } from './TriangleTree';

const epsilon = 0.0001;
const golden = 2.399963229728653;

function smooth(a: number, b: number, x: number) {
  if (a === b) return +(x >= b);
  const t = Math.min(1, Math.max(0, (x-a)/(b-a)));
  return t*t*(3-2*t);
}

function incoming(scene: Snapshot, p: Vec, dir: Vec, out: Vec, depth: number, seed: number): boolean {
  const { tree } = scene;
  const id = tree.hit(p, dir);
  if (id < 0) {
    for (let k = 0; k < 3; k++) out[k] = scene.environment?.[k] ?? 0;
    return true;
  }
  const i = id*stride, t = tree.triangles;
  const nx = t[i+9], ny = t[i+10], nz = t[i+11];
  // Opaque back faces block transport and never emit through thin walls.
  if (nx*dir[0]+ny*dir[1]+nz*dir[2] >= 0) {
    out.fill(0);
    return false;
  }
  const { diffuse, emission } = scene.finishes[scene.materials[id]];
  for (let k = 0; k < 3; k++) out[k] = emission[k];
  if (!diffuse[0] && !diffuse[1] && !diffuse[2]) return true;
  const hit: Vec = [p[0]+dir[0]*tree.distance+nx*epsilon, p[1]+dir[1]*tree.distance+ny*epsilon,
    p[2]+dir[2]*tree.distance+nz*epsilon];
  const l: Vec = [0,0,0];
  for (const light of scene.lights) {
    let distance = Infinity, weight = 1;
    if (light.type === 'directional') {
      for (let k = 0; k < 3; k++) l[k] = light.toward[k];
    } else {
      for (let k = 0; k < 3; k++) l[k] = light.position[k]-hit[k];
      distance = Math.hypot(...l);
      if (distance <= epsilon) continue;
      for (let k = 0; k < 3; k++) l[k] /= distance;
      if (light.radiusSquared) weight = 1/Math.max(distance*distance, light.radiusSquared);
      if (light.type === 'spot') {
        if (distance >= light.range) continue;
        const d = light.toward;
        weight *= smooth(light.outer, light.inner, d[0]*l[0]+d[1]*l[1]+d[2]*l[2]);
        weight *= light.radiusSquared ? 1-smooth(0.9*light.range, light.range, distance)
          : 1-smooth(0, light.range, distance);
      } else if (!light.radiusSquared) {
        const [a,b,c] = light.attenuation;
        weight = 1/Math.max(1e-8, a + distance*(b+c*distance));
      }
    }
    weight *= (l[0]*nx+l[1]*ny+l[2]*nz) / Math.PI;
    if (weight <= 0 || tree.hit(hit, l, distance-epsilon, true) >= 0) continue;
    for (let k = 0; k < 3; k++) out[k] += diffuse[k]*light.color[k]*weight;
  }
  if (depth > 1) {
    const next = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const r = (Math.imul(next, 1664525) + 1013904223) >>> 0;
    const direction = hemisphere([nx,ny,nz], r/2**32, next*(2*Math.PI/2**32));
    incoming(scene, hit, direction, l, depth-1, r);
    for (let k = 0; k < 3; k++) out[k] += diffuse[k]*l[k];
  }
  return true;
}

function hemisphere(n: Vec, u: number, angle: number): Vec {
  const a = Math.sqrt(u)*Math.cos(angle), b = Math.sqrt(u)*Math.sin(angle), c = Math.sqrt(1-u);
  const [x,y,z] = n;
  const length = Math.hypot(x,y);
  const s = length ? y/length : 1, t = length ? -x/length : 0;
  return [s*a+t*z*b+x*c, t*a-s*z*b+y*c, (s*y-t*x)*b+z*c];
}

export function validateSamples(samples: number, bounces: number) {
  if (!Number.isInteger(samples) || samples < 1 || samples > 65536 ||
      !Number.isInteger(bounces) || bounces < 1 || bounces > 8) throw new RangeError('Invalid transport settings');
}

// Irradiance / pi. Primary analytic lights are deliberately absent at the
// receiver. Cosine-weighted sampling already includes the Lambertian kernel.
export function irradiance(scene: Snapshot, point: Vec, normal: Vec, samples: number, bounces = 1) {
  validateSamples(samples, bounces);
  const n = normalize([...normal]);
  const p: Vec = [point[0]+epsilon*n[0], point[1]+epsilon*n[1], point[2]+epsilon*n[2]];
  const result: Vec = [0,0,0], rgb: Vec = [0,0,0];
  for (let j = 0; j < samples; j++) {
    const d = hemisphere(n, (j+0.5)/samples, j*golden+0.37);
    incoming(scene, p, d, rgb, bounces, Math.imul(j+1, 2654435761));
    for (let k = 0; k < 3; k++) result[k] += rgb[k]/samples;
  }
  return result;
}

// First-order cosine-convolved SH in Cartesian form. Store [constant,x,y,z]
// per channel, matching the three adjacent volumes in the R6.4.0 prototype.
export function probe(scene: Snapshot, point: Vec, samples: number, bounces: number) {
  validateSamples(samples, bounces);
  const coefficients = new Float64Array(12);
  const rgb: Vec = [0,0,0];
  let back = 0;
  for (let j = 0; j < samples; j++) {
    const y = 1-2*(j+0.5)/samples;
    const r = Math.sqrt(1-y*y), angle = j*golden;
    const dir: Vec = [r*Math.cos(angle), y, r*Math.sin(angle)];
    if (!incoming(scene, point, dir, rgb, bounces, Math.imul(j+1, 2654435761))) back++;
    for (let k = 0; k < 3; k++) {
      const value = rgb[k]/samples;
      coefficients[4*k] += value;
      for (let axis = 0; axis < 3; axis++) coefficients[4*k+axis+1] += 2*value*dir[axis];
    }
  }
  return back > samples/2 ? undefined : coefficients;
}
