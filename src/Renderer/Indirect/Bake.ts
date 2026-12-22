import { lightmapPadding, packLightmapAtlas, type LightmapTile } from '../Drawables/LightmapAtlas';
import type { LightmapCharts, LightmapChart } from '../Drawables/LightmapCharts';
import { bakeProbe, cellVisibility, createField, subdivisions, type Grid } from './Probes';
import type { Snapshot } from './Snapshot';
import { irradiance, validateSamples } from './Transport';
import { stride, type Vec } from './TriangleTree';

type Streams = ReturnType<LightmapCharts['copyStreams']>;
type Settings = {
  grid?: Grid;
  atlas?: Parameters<typeof packLightmapAtlas>[1];
  samples: number;
  probeSamples?: number;
  bounces?: number;
  signal?: AbortSignal;
  progress?: (completed: number, total: number) => void;
};

function* raster(scene: Snapshot, origin: number, chart: LightmapChart, streams: Streams,
  tile: LightmapTile, page: Float32Array, size: number, samples: number, bounces: number) {
  const { width, height, scale, offset } = tile;
  const mask = new Uint8Array(width*height);
  const { indices, uv, sourceTriangles } = streams;
  const u = (i: number) => (uv[indices[i]*2]*scale[0]+offset[0])*size-tile.x;
  const v = (i: number) => (uv[indices[i]*2+1]*scale[1]+offset[1])*size-tile.y;
  const t = scene.tree.triangles;
  let covered = 0;
  for (let i = chart.firstIndex; i < chart.firstIndex+chart.indexCount; i += 3) {
    const j = (origin+sourceTriangles[i/3])*stride;
    const n: Vec = [t[j+9],t[j+10],t[j+11]];
    const a = u(i), b = v(i), c = u(i+1), d = v(i+1), e = u(i+2), f = v(i+2);
    const det = (c-a)*(f-b)-(e-a)*(d-b);
    for (let y = Math.floor(Math.min(b,d,f)); y+0.5 <= Math.max(b,d,f); y++) {
      for (let x = Math.floor(Math.min(a,c,e)); x+0.5 <= Math.max(a,c,e); x++) {
        const id = y*width+x;
        if (mask[id]) continue;
        const s = ((x+0.5-a)*(f-b)-(y+0.5-b)*(e-a))/det;
        const r = ((y+0.5-b)*(c-a)-(x+0.5-a)*(d-b))/det;
        if (!(s >= 0 && r >= 0 && s+r <= 1)) continue;
        const p: Vec = [0,0,0];
        for (let k = 0; k < 3; k++) p[k] = t[j+k]+s*t[j+3+k]+r*t[j+6+k];
        const rgb = irradiance(scene, p, n, samples, bounces);
        const target = ((tile.y+y)*size+tile.x+x)*4;
        page.set(rgb, target);
        page[target+3] = 1;
        mask[id] = 1;
        covered++;
        if (covered % Math.max(1, Math.floor(1024/samples)) === 0) yield;
      }
    }
  }
  const source = lightmapPadding(tile, mask);
  if (source) for (let i = 0; i < source.length; i++) {
    if (mask[i]) continue;
    const from = ((tile.y+Math.floor(source[i]/width))*size+tile.x+source[i]%width)*4;
    const to = ((tile.y+Math.floor(i/width))*size+tile.x+i%width)*4;
    page.copyWithin(to, from, from+4);
  }
  return covered;
}

function reduce(page: Float32Array, size: number) {
  const next = new Float32Array(size*size);
  for (let y = 0; y < size; y += 2) for (let x = 0; x < size; x += 2) {
    for (let k = 0; k < 4; k++) {
      const j = 4*(y*size+x)+k, row = j+4*size;
      next[y*size+2*x+k] = (page[j]+page[j+4]+page[row]+page[row+4])/4;
    }
  }
  return next;
}

// Only publish complete CPU results. No GPU work, persistence or frame callbacks.
export async function bakeIndirect(scene: Snapshot, settings: Settings) {
  const { samples, probeSamples = samples, bounces = 1, signal, progress } = settings;
  signal?.throwIfAborted();
  validateSamples(samples,bounces);
  validateSamples(probeSamples,bounces);
  const atlas = packLightmapAtlas(scene.receivers, settings.atlas);
  if (atlas.pageBytes > 32*1024*1024) throw new RangeError('Indirect page budget exceeded');
  const field = settings.grid && createField(settings.grid);
  const cells = field ? field.size.reduce((n,s) => n*(s-1), 1) : 0;
  const visibility = new Uint32Array(cells * subdivisions**3 / 4);
  const total = atlas.mapped + (field?.count ?? 0) + cells;
  const levels: Float32Array[] = [];
  let completed = 0, covered = 0, scratch = 0;
  let deadline = performance.now()+12;
  async function pause() {
    progress?.(completed,total);
    await new Promise(resolve => setTimeout(resolve,0));
    signal?.throwIfAborted();
    deadline = performance.now()+12;
  }
  if (atlas.mapped) {
    const page = new Float32Array(atlas.size*atlas.size*4);
    levels.push(page);
    const cache = new Map<LightmapCharts, Streams>();
    for (const [key, { geometry, bindings }] of atlas.placements) {
      if (!geometry) continue;
      if (!cache.has(geometry)) cache.set(geometry, geometry.copyStreams());
      for (const [i, binding] of bindings.entries()) {
        const { tile } = binding;
        if (typeof tile === 'string') continue;
        scratch = Math.max(scratch, tile.width*tile.height*9);
        const job = raster(scene, scene.offsets.get(key)!, geometry.charts[i], cache.get(geometry)!,
          tile, page, atlas.size, samples, bounces);
        let step = job.next();
        while (!step.done) {
          if (performance.now() >= deadline) await pause();
          step = job.next();
        }
        if (!step.value) {
          binding.tile = 'tiny';
          atlas.mapped--;
          atlas.mappedArea -= binding.area;
        }
        covered += step.value;
        completed++;
        if (performance.now() >= deadline) await pause();
      }
    }
    for (let m = 0; m < atlas.maxMip; m++) levels.push(reduce(levels[m], atlas.size >> m));
  }
  if (field) for (let i = 0; i < field.count; i++) {
    bakeProbe(scene, field, i, probeSamples, bounces);
    completed++;
    if (performance.now() >= deadline) await pause();
  }
  if (field) for (let i = 0; i < cells; i++) {
    cellVisibility(scene, field, visibility, i);
    completed++;
    if (performance.now() >= deadline) await pause();
  }
  progress?.(completed,total);
  signal?.throwIfAborted();
  return { atlas, receivers: scene.receivers, levels, field, visibility, covered, paddingScratchBytes: scratch,
    replacesEnvironmentDiffuse: !!scene.environment };
}

export type IndirectBake = Awaited<ReturnType<typeof bakeIndirect>>;
