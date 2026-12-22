import type { GeometryData } from './Geometry';
import { lightmapCharts, withinChartBudget, type LightmapChart, type LightmapCharts } from './LightmapCharts';

export type LightmapReceiver = {
  /** Scene-relative placement key, including prefab boundaries. */
  key: string;
  geometry: GeometryData;
  transform: ArrayLike<number>;
};

export type LightmapTile = {
  page: 0;
  /** Outer rectangle in level-zero texels, including the filter border. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** normalized atlas UV = chart UV * scale + offset */
  scale: readonly [number, number];
  offset: readonly [number, number];
};

export type ChartBinding = {
  area: number;
  tile: LightmapTile | 'tiny' | 'collapsed' | 'oversize' | 'full';
};

export type ReceiverBinding = {
  /** Undefined for over-budget geometry. Uncharted triangles also use probes. */
  geometry?: LightmapCharts;
  /** Same order as geometry.charts, including separate edge and cap ranges. */
  bindings: ChartBinding[];
};

type Input = ReturnType<typeof readGeometry>;

function readGeometry(mesh: GeometryData) {
  const geometry = lightmapCharts(mesh);
  const positions = new Float32Array(mesh.vertexCount * 4);
  mesh.copyTo('vertices', positions.buffer);
  return { geometry, positions, ...geometry.copyStreams() };
}

// Measure the actual triangles, including nonuniform scale, shear and mirrors.
// Integrate both UV derivatives for aspect ratio, then normalize their product
// to match world area even when projection foreshortens a curved surface.
function measure(input: Input, chart: LightmapChart, m: ArrayLike<number>, density: number) {
  const { positions: p, sourceVertices, uv, indices } = input;
  function edge(a: number, b: number, axis: number) {
    const i = sourceVertices[a]*4, j = sourceVertices[b]*4;
    return m[axis]*(p[j]-p[i]) + m[axis+4]*(p[j+1]-p[i+1]) + m[axis+8]*(p[j+2]-p[i+2]);
  }
  let area = 0, projected = 0, uLength = 0, vLength = 0;
  for (let i = chart.firstIndex; i < chart.firstIndex + chart.indexCount; i += 3) {
    const a = indices[i], b = indices[i+1], c = indices[i+2];
    const x = edge(a,b,0), y = edge(a,b,1), z = edge(a,b,2);
    const r = edge(a,c,0), s = edge(a,c,1), t = edge(a,c,2);
    const u = uv[2*b]-uv[2*a], v = uv[2*b+1]-uv[2*a+1];
    const du = uv[2*c]-uv[2*a], dv = uv[2*c+1]-uv[2*a+1];
    area += Math.hypot(y*t-z*s, z*r-x*t, x*s-y*r) / 2;
    projected += (u*dv-v*du) / 2;
    // The determinant cancels against the projected triangle area weight.
    uLength += Math.hypot(x*dv-r*v, y*dv-s*v, z*dv-t*v);
    vLength += Math.hypot(r*u-x*du, s*u-y*du, t*u-z*du);
  }
  const ratio = uLength / vLength;
  const scale = density * Math.sqrt(area / projected);
  return { area, sx: scale * Math.sqrt(ratio), sy: scale / Math.sqrt(ratio) };
}

type Request = {
  binding: ChartBinding;
  chart: LightmapChart;
  width: number;
  height: number;
  sx: number;
  sy: number;
};

// Each column covers one texel at the coarsest allowed mip. Both ends of
// every rectangle align with box-filter boundaries at all retained levels.
function skyline(size: number, step: number) {
  const heights = new Uint16Array(size / step);
  return (width: number, height: number) => {
    const columns = width / step;
    let best = size, column = -1;
    for (let left = 0; left + columns <= heights.length; left++) {
      let top = 0;
      for (let i = left; i < left + columns; i++) {
        top = Math.max(top, heights[i]);
        if (top >= best) {
          left = i;
          break;
        }
      }
      if (top < best) {
        best = top;
        column = left;
        if (!best) break;
      }
    }
    if (best + height > size) return undefined;
    heights.fill(best + height, column, column + columns);
    return { x: column * step, y: best };
  };
}

export function packLightmapAtlas(receivers: readonly LightmapReceiver[],
  { size = 1024, density = 32, maxMip = 2 } = {}) {
  if (!Number.isInteger(size) || size < 4 || size > 8192 || (size & (size-1)) !== 0
    || !Number.isInteger(maxMip) || maxMip < 0 || maxMip > Math.log2(size)-2
    || !(density > 0 && Number.isFinite(density))) {
    throw new RangeError('Invalid lightmap page, density or mip limit');
  }
  const gutter = 2 ** maxMip;
  const align = (n: number) => (Math.ceil(n / gutter) + 2) * gutter;
  const inputs = new Map<GeometryData, Input>();
  const placements = new Map<string, ReceiverBinding>();
  const requests: Request[] = [];
  // Stable sort preserves placement key and chart order for equal priorities.
  const sorted = [...receivers].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  for (const { key, geometry, transform } of sorted) {
    if (!key || placements.has(key)) throw new RangeError('Missing or duplicate lightmap placement key');
    if (transform.length !== 16 || !Array.from(transform).every(Number.isFinite)) {
      throw new RangeError('Invalid lightmap placement transform');
    }
    const bindings: ChartBinding[] = [];
    if (!withinChartBudget(geometry)) {
      placements.set(key, { bindings });
      continue;
    }
    let input = inputs.get(geometry);
    if (!input) {
      input = readGeometry(geometry);
      inputs.set(geometry, input);
    }
    placements.set(key, { geometry: input.geometry, bindings });
    for (const chart of input.geometry.charts) {
      const { area, sx, sy } = measure(input, chart, transform, density);
      const binding: ChartBinding = { area, tile: 'collapsed' };
      bindings.push(binding);
      if (!area) continue;
      const spanU = (chart.max[0] - chart.min[0]) * sx;
      const spanV = (chart.max[1] - chart.min[1]) * sy;
      if (area * density * density < 4 || Math.min(spanU, spanV) < 1) {
        binding.tile = 'tiny';
        continue;
      }
      const width = align(spanU);
      const height = align(spanV);
      if (!(width <= size && height <= size && width > 2*gutter && height > 2*gutter)) {
        binding.tile = 'oversize';
        continue;
      }
      requests.push({ binding, chart, width, height, sx, sy });
    }
  }

  const place = skyline(size, gutter);
  let allocated = 0, mapped = 0, mappedArea = 0;
  requests.sort((a, b) => b.binding.area - a.binding.area);
  for (const { binding, chart, width, height, sx, sy } of requests) {
    const origin = place(width, height);
    if (!origin) {
      binding.tile = 'full';
      continue;
    }
    const { x, y } = origin;
    binding.tile = {
      page: 0, x, y, width, height,
      scale: [sx / size, sy / size],
      offset: [(x + gutter - chart.min[0]*sx) / size, (y + gutter - chart.min[1]*sy) / size],
    };
    allocated += width * height;
    mappedArea += binding.area;
    mapped++;
  }
  let pageBytes = 0;
  if (mapped) for (let level = 0; level <= maxMip; level++) pageBytes += (size >> level) ** 2 * 8;
  return { size, density, maxMip, gutter, placements, mapped, mappedArea, allocated, pageBytes };
}

// Index into a tile-local row-major bake buffer, including the border. Extend
// valid samples through unused corners and gutters before generating mipmaps.
// Multi-source breadth-first expansion breaks equal-distance ties in scan order.
// No usable samples (e.g. a rejected bake) means the receiver must use probes.
export function lightmapPadding(tile: LightmapTile, coverage: Uint8Array): Int32Array | undefined {
  const { width, height } = tile;
  const count = width * height;
  if (coverage.length !== count) throw new RangeError('Lightmap coverage size mismatch');
  const source = new Int32Array(count).fill(-1);
  const queue = new Uint32Array(count);
  let tail = 0;
  for (let i = 0; i < count; i++) {
    if (!coverage[i]) continue;
    source[i] = i;
    queue[tail++] = i;
  }
  if (!tail) return undefined;
  function visit(i: number, from: number) {
    if (source[i] !== -1) return;
    source[i] = source[from];
    queue[tail++] = i;
  }
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    if (i % width) visit(i-1, i);
    if (i % width < width-1) visit(i+1, i);
    if (i >= width) visit(i-width, i);
    if (i + width < count) visit(i+width, i);
  }
  return source;
}
