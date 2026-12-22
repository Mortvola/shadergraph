import type { GeometryData } from './Geometry';

export type ChartSettings = {
  /** Largest deviation from the chart's first face, in degrees. */
  maxAngle?: number;
};

type Point = readonly [number, number];
type Vector = readonly [number, number, number];
type Triangle = [Point, Point, Point];

export type LightmapChart = Readonly<{
  // Offsets refer to the derived streams. UVs use object units relative to
  // the seed corner. Each chart has a separate domain until atlas packing.
  firstIndex: number;
  indexCount: number;
  firstVertex: number;
  vertexCount: number;
  min: Point;
  max: Point;
  surface: 'full' | 'edge' | 'caps';
}>;

type Streams = {
  uv: Float32Array;
  indices: Uint16Array | Uint32Array;
  sourceVertices: Uint32Array;
  sourceTriangles: Uint32Array;
  skippedTriangles: Uint32Array;
};

export type LightmapCharts = Readonly<{
  charts: readonly LightmapChart[];
  byteLength: number;
  copyStreams(): Streams;
}>;

// Keep scratch bounded for editor preparation. Large imports can use probes.
// Limit the pairwise intersection checks within any one planar patch.
const maxTriangles = 131072;
const maxChartFaces = 256;

function dot(a: Vector, b: Vector) {
  return a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
}

function cross(a: Vector, b: Vector): Vector {
  return [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
}

function unit(n: Vector): Vector {
  const length = Math.sqrt(dot(n, n));
  return [n[0]/length, n[1]/length, n[2]/length];
}

function orient(a: Point, b: Point, c: Point) {
  return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
}

// For CCW triangles a separating edge permits shared boundaries, including
// a common vertex. A duplicate or folded interior has no separating edge.
function separated(a: Triangle, b: Triangle) {
  for (let i = 0; i < 3; i++) {
    const x = a[i], y = a[(i + 1) % 3];
    if (orient(x, y, b[0]) <= 0 && orient(x, y, b[1]) <= 0 && orient(x, y, b[2]) <= 0) return true;
  }
  return false;
}

export function withinChartBudget(mesh: GeometryData) {
  return mesh.indexCount <= 3 * maxTriangles && mesh.vertexCount <= 3 * maxTriangles;
}

function build(mesh: GeometryData, angle: number): LightmapCharts {
  const count = mesh.indexCount / 3;
  if (!withinChartBudget(mesh)) {
    throw new RangeError('Geometry exceeds the lightmap chart preparation budget');
  }
  const positions = new Float32Array(mesh.vertexCount * 4);
  const Index = mesh.indexFormat === 'uint16' ? Uint16Array : Uint32Array;
  const source = new Index(mesh.indexCount);
  mesh.copyTo('vertices', positions.buffer);
  mesh.copyTo('indices', source.buffer);
  function delta(i: number, j: number): Vector {
    const a = 4*i, b = 4*j;
    return [positions[a]-positions[b], positions[a+1]-positions[b+1], positions[a+2]-positions[b+2]];
  }

  const normals: (Vector | undefined)[] = new Array(count);
  const neighbors = new Int32Array(source.length).fill(-1);
  const skipped: number[] = [];
  // Match only oppositely directed pairs of indexed edges. Existing seams,
  // non-manifold edges and the extrusion material boundary remain cuts.
  const edges = new Map<number, number>();
  const next = (i: number) => i % 3 === 2 ? i - 2 : i + 1;
  for (let i = 0; i < source.length; i += 3) {
    if (i === mesh.edgeIndexCount) edges.clear();
    const a = delta(source[i+1], source[i]), b = delta(source[i+2], source[i]);
    const n = cross(a, b);
    if (dot(n, n) <= 1e-14 * dot(a, a) * dot(b, b)) {
      skipped.push(i / 3);
      continue;
    }
    normals[i/3] = unit(n);
    for (let j = i; j < i+3; j++) {
      const x = source[j], y = source[next(j)];
      const key = Math.min(x, y) * mesh.vertexCount + Math.max(x, y);
      const other = edges.get(key);
      if (other === undefined) {
        edges.set(key, j);
      } else if (other >= 0) {
        const pair = neighbors[other];
        if (pair >= 0) {
          neighbors[other] = neighbors[pair] = -1;
          edges.set(key, -1);
        } else if (source[other] === y) {
          neighbors[j] = other;
          neighbors[other] = j;
        } else edges.set(key, -1);
      }
    }
  }
  edges.clear();

  const charts: LightmapChart[] = [];
  const uv: number[] = [], indices: number[] = [], vertices: number[] = [], triangles: number[] = [];
  const visited = new Uint32Array(count);
  const threshold = Math.cos(angle * Math.PI / 180) - 1e-12;
  for (let seed = 0; seed < count; seed++) {
    const normal = normals[seed];
    if (!normal) continue;
    const firstVertex = vertices.length, firstIndex = indices.length;
    const u = unit(cross(Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1], normal));
    const v = cross(normal, u);
    const origin = source[seed*3];
    function project(index: number): Point {
      const p = delta(index, origin);
      return [Math.fround(dot(u, p)), Math.fround(dot(v, p))];
    }
    const remap = new Map<number, number>();
    const accepted: Triangle[] = [];
    const queue = [seed];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let head = 0; head < queue.length && accepted.length < maxChartFaces; head++) {
      const face = queue[head], i = face*3;
      const candidate = normals[face];
      if (!candidate || visited[face] === seed+1) continue;
      visited[face] = seed+1;
      if (dot(normal, candidate) < threshold) continue;
      const t: Triangle = [project(source[i]), project(source[i+1]), project(source[i+2])];
      // Validate the actual float32 coordinates. A remote tiny face may
      // collapse here but still be usable when projected from its own seed.
      if (!t.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1])) || !(orient(...t) > 0)) {
        if (face === seed) {
          skipped.push(face);
          normals[face] = undefined;
        }
        continue;
      }
      if (accepted.some(other => !separated(t, other) && !separated(other, t))) continue;
      accepted.push(t);
      normals[face] = undefined;
      triangles.push(face);
      for (let k = 0; k < 3; k++) {
        const vertex = source[i+k];
        let index = remap.get(vertex);
        if (index === undefined) {
          index = vertices.length;
          remap.set(vertex, index);
          vertices.push(vertex);
          const [x, y] = t[k];
          uv.push(x, y);
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
        indices.push(index);
        const neighbor = neighbors[i+k];
        if (neighbor >= 0) queue.push(Math.floor(neighbor / 3));
      }
    }
    if (accepted.length) charts.push(Object.freeze({
      firstVertex, vertexCount: vertices.length - firstVertex,
      firstIndex, indexCount: indices.length - firstIndex,
      min: Object.freeze([minX, minY] as const), max: Object.freeze([maxX, maxY] as const),
      surface: !mesh.edgeIndexCount ? 'full' : seed*3 < mesh.edgeIndexCount ? 'edge' : 'caps',
    }));
  }
  const OutputIndex = vertices.length <= 65536 ? Uint16Array : Uint32Array;
  return seal(charts, {
    uv: new Float32Array(uv), indices: new OutputIndex(indices),
    sourceVertices: new Uint32Array(vertices), sourceTriangles: new Uint32Array(triangles),
    skippedTriangles: new Uint32Array(skipped),
  });
}

// Keep cached typed arrays private. Packing a placement can mutate its own copy.
function seal(charts: LightmapChart[], data: Streams): LightmapCharts {
  return Object.freeze({
    charts: Object.freeze(charts),
    byteLength: Object.values(data).reduce((n, a) => n + a.byteLength, 0),
    copyStreams: () => ({
      uv: data.uv.slice(), indices: data.indices.slice(), sourceVertices: data.sourceVertices.slice(),
      sourceTriangles: data.sourceTriangles.slice(), skippedTriangles: data.skippedTriangles.slice(),
    }),
  });
}

// GeometryData is immutable. Replacing a shape or reimporting a mesh creates
// a new revision. Retain only the last setting for each live revision.
const cache = new WeakMap<GeometryData, { angle: number; result: LightmapCharts }>();

export function lightmapCharts(mesh: GeometryData, { maxAngle = 35 }: ChartSettings = {}): LightmapCharts {
  if (!Number.isFinite(maxAngle) || maxAngle < 0 || maxAngle > 60) {
    throw new RangeError('Expected a chart angle from 0 to 60 degrees');
  }
  const existing = cache.get(mesh);
  if (existing?.angle === maxAngle) return existing.result;
  const result = build(mesh, maxAngle);
  cache.set(mesh, { angle: maxAngle, result });
  return result;
}
