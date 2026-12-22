import { normalize, type Snapshot } from './Snapshot';
import { probe } from './Transport';
import type { Vec } from './TriangleTree';

export type Grid = { min: Vec; max: Vec; size: Vec };

export function createField(grid: Grid) {
  const { min, max, size } = structuredClone(grid);
  const count = size[0]*size[1]*size[2];
  if (count > 131072 || size.some((n,k) => !Number.isInteger(n) || n < 2 ||
      !Number.isFinite(max[k]-min[k]) || !(max[k] > min[k]))) throw new RangeError('Invalid probe volume');
  const step = size.map((n,k) => (max[k]-min[k])/(n-1));
  return { min, max, size, step, count, valid: new Uint8Array(count), data: new Float32Array(count*12) };
}

export type Field = ReturnType<typeof createField>;

function position(field: Field, i: number): Vec {
  const [w,h] = field.size, { min, step } = field;
  return [min[0]+(i%w)*step[0], min[1]+(Math.floor(i/w)%h)*step[1], min[2]+Math.floor(i/(w*h))*step[2]];
}

export function bakeProbe(scene: Snapshot, field: Field, index: number, samples: number, bounces: number) {
  const c = probe(scene, position(field, index), samples, bounces);
  field.valid[index] = c ? 1 : 0;
  if (c) for (let k = 0; k < 3; k++) field.data.set(c.subarray(k*4,k*4+4), 4*(index+k*field.count));
}

// CPU reference for the receiver pass. Cull occluded neighbors before
// renormalization. Undefined delegates to existing live environment lighting.
export function sampleField(scene: Snapshot, field: Field, p: Vec, normal: Vec) {
  const { min, max, size, step, valid, data, count } = field;
  if (p.some((x,k) => x < min[k] || x > max[k])) return;
  const n = normalize([...normal]);
  const origin: Vec = [p[0]+0.0001*n[0], p[1]+0.0001*n[1], p[2]+0.0001*n[2]];
  const cell = p.map((x,k) => (x-min[k])/step[k]);
  const base = cell.map((x,k) => Math.min(size[k]-2, Math.floor(x)));
  const f = cell.map((x,k) => x-base[k]);
  const result: Vec = [0,0,0];
  let sum = 0;
  for (let corner = 0; corner < 8; corner++) {
    let id = 0, weight = 1;
    for (let k = 2; k >= 0; k--) {
      const side = (corner >> k) & 1;
      id = id*size[k] + base[k]+side;
      weight *= side ? f[k] : 1-f[k];
    }
    if (!valid[id] || weight <= 0) continue;
    const delta = position(field, id);
    for (let k = 0; k < 3; k++) delta[k] -= origin[k];
    if (scene.tree.hit(origin, delta, 1, true) >= 0) continue;
    for (let k = 0; k < 3; k++) {
      const j = 4*(id+k*count);
      result[k] += weight*(data[j]+data[j+1]*n[0]+data[j+2]*n[1]+data[j+3]*n[2]);
    }
    sum += weight;
  }
  if (!sum) return;
  for (let k = 0; k < 3; k++) result[k] = Math.max(0,result[k]/sum);
  return result;
}

// A byte per subcell selects the visible corners of its parent grid cell.
// Grid resolution is capped by createField. Pack four bytes per shader word.
export const subdivisions = 4;

export function cellVisibility(scene: Snapshot, field: Field, masks: Uint32Array, cell: number) {
  const { size, min, step, valid } = field;
  const w = size[0]-1, h = size[1]-1;
  const base = [cell%w, Math.floor(cell/w)%h, Math.floor(cell/(w*h))];
  const p: Vec = [0,0,0], delta: Vec = [0,0,0];
  const n = subdivisions;
  for (let corner = 0; corner < 8; corner++) {
    const x = base[0]+(corner&1), y = base[1]+((corner>>1)&1), z = base[2]+(corner>>2);
    const id = x + size[0]*(y+size[1]*z);
    if (!valid[id]) continue;
    const target = position(field,id);
    for (let j = 0; j < n**3; j++) {
      let sub = j;
      for (let k = 0; k < 3; k++) {
        p[k] = min[k]+step[k]*(base[k]+(sub%n+0.5)/n);
        delta[k] = target[k]-p[k];
        sub = Math.floor(sub/n);
      }
      if (scene.tree.hit(p,delta,1,true) < 0) {
        const i = cell*n**3+j;
        masks[i>>2] |= 1 << (8*(i&3)+corner);
      }
    }
  }
}
