import type Light from '../Drawables/Light';
import type { LightmapReceiver } from '../Drawables/LightmapAtlas';
import type { GeometryData } from '../Drawables/Geometry';
import { stride, TriangleTree, type Vec } from './TriangleTree';

export type Finish = { albedo: Vec; metallic?: number; emission?: Vec };
export type Contributor = LightmapReceiver & {
  fixed: boolean;
  receive: boolean;
  material: Finish;
  edge?: Finish;
};

export type Source = {
  key: string;
  color: Vec;
  type: 'directional' | 'point' | 'spot';
  position: Vec;
  toward: Vec;
  radiusSquared: number;
  attenuation: Vec;
  range: number;
  inner: number;
  outer: number;
};

export function vector(a: ArrayLike<number>): Vec {
  return [a[0], a[1], a[2]];
}

export function normalize(v: Vec) {
  const length = Math.hypot(...v);
  if (!Number.isFinite(length) || !length) throw new RangeError('Invalid direction');
  for (let k = 0; k < 3; k++) v[k] /= length;
  return v;
}

// Use the same photometric units, temperature, cone and radius as direct lighting.
export function selectedLight(key: string, light: Light): Source | undefined {
  if (!light.enabled || !light.renderNode?.active || !light.renderNode.isStatic) return;
  const { props, lighting } = light;
  return {
    key, type: props.lightType, color: vector(lighting.color), position: vector(light.worldPosition),
    toward: props.lightType === 'point' ? [0,0,1] : normalize(vector(light.directionToLight)),
    radiusSquared: lighting.radiusSquared, range: props.spotRange,
    attenuation: [props.constant, props.linear, props.quadratic],
    inner: lighting.innerCosine, outer: lighting.outerCosine,
  };
}

function finish({ albedo, metallic = 0, emission = [0,0,0] }: Finish) {
  if (![...albedo, metallic, ...emission].every(x => Number.isFinite(x) && x >= 0)
    || metallic > 1 || albedo.some(x => x > 1)) throw new RangeError('Invalid bake material');
  return { diffuse: albedo.map(x => x * (1-metallic)), emission: vector(emission) };
}

function read(mesh: GeometryData) {
  const p = new Float32Array(mesh.vertexCount*4);
  const indices = mesh.indexFormat === 'uint16' ? new Uint16Array(mesh.indexCount) : new Uint32Array(mesh.indexCount);
  mesh.copyTo('vertices', p.buffer);
  mesh.copyTo('indices', indices.buffer);
  return { p, indices };
}

export type Snapshot = ReturnType<typeof snapshot>;

export function snapshot(objects: readonly Contributor[], sources: readonly Source[], environment?: Vec) {
  const fixed = objects.filter(o => o.fixed).sort((a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const count = fixed.reduce((n, o) => n + o.geometry.indexCount/3, 0);
  // Bound the tree and triangle payload before allocating editor scratch.
  if (count > 300000) throw new RangeError('Indirect triangle budget exceeded');
  const triangles = new Float64Array(count*stride);
  const materials = new Uint32Array(count);
  const finishes: ReturnType<typeof finish>[] = [];
  const offsets = new Map<string, number>();
  const emitters = new Set<string>();
  const receivers: LightmapReceiver[] = [];
  const cache = new Map<GeometryData, ReturnType<typeof read>>();
  let cursor = 0;
  for (const item of fixed) {
    const { key, geometry } = item;
    if (!key || offsets.has(key)) throw new RangeError('Duplicate or missing contributor key');
    const m = Array.from(item.transform);
    if (m.length !== 16 || !m.every(Number.isFinite)) throw new RangeError('Invalid transform');
    const sign = Math.sign(m[0]*(m[5]*m[10]-m[6]*m[9]) + m[1]*(m[6]*m[8]-m[4]*m[10])
      + m[2]*(m[4]*m[9]-m[5]*m[8]));
    if (!sign) continue;
    offsets.set(key, cursor);
    if (item.receive) receivers.push({ key, geometry, transform: m });
    const main = finishes.push(finish(item.material))-1;
    const edge = item.edge ? finishes.push(finish(item.edge))-1 : main;
    if (finishes[main].emission.some(Boolean) || finishes[edge].emission.some(Boolean)) emitters.add(key);
    if (!cache.has(geometry)) cache.set(geometry, read(geometry));
    const { p, indices } = cache.get(geometry)!;
    const t = triangles;
    for (let i = 0; i < indices.length; i += 3, cursor++) {
      materials[cursor] = i < geometry.edgeIndexCount ? edge : main;
      const j = cursor*stride;
      for (let corner = 0; corner < 3; corner++) {
        const v = indices[i+corner]*4;
        for (let k = 0; k < 3; k++) {
          const world = p[v]*m[k] + p[v+1]*m[k+4] + p[v+2]*m[k+8] + m[k+12];
          t[j+corner*3+k] = corner ? world - t[j+k] : world;
        }
      }
      const x = t[j+4]*t[j+8]-t[j+5]*t[j+7];
      const y = t[j+5]*t[j+6]-t[j+3]*t[j+8];
      const z = t[j+3]*t[j+7]-t[j+4]*t[j+6];
      const length = Math.hypot(x,y,z);
      if (length) {
        t[j+9] = sign*x/length;
        t[j+10] = sign*y/length;
        t[j+11] = sign*z/length;
      }
    }
  }
  if (environment?.some(v => !Number.isFinite(v) || v < 0)) throw new RangeError('Invalid sky radiance');

  for (const light of sources) {
    if (!light.key || emitters.has(light.key)) throw new RangeError('Duplicate or missing indirect source');
    if (light.color.some(v => !Number.isFinite(v) || v < 0)) throw new RangeError('Invalid light color');
    emitters.add(light.key);
  }
  return { tree: new TriangleTree(triangles), receivers, offsets, finishes, materials,
    lights: structuredClone([...sources]), environment: environment && vector(environment) };
}
