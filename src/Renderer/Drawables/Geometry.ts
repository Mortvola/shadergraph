import type { Vec3, Vec4 } from 'wgpu-matrix';
import { vec3, vec4 } from 'wgpu-matrix';
import { intersectTriangle } from '../Math';

// Bound the largest attribute to 64 MiB and the index buffer to 48 MiB.
export const maxGeometryVertices = 4 * 1024 * 1024;
export const maxGeometryIndices = 12 * 1024 * 1024;

export type GeometryArrays = {
  vertices: Float32Array;
  normals: Float32Array;
  texcoords: Float32Array;
  indices: Uint16Array | Uint32Array;
};

export type GeometryBuffer = keyof GeometryArrays;

function finiteFloat(value: number) {
  if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
    throw new RangeError('Expected a finite float32 geometry coordinate');
  }
  return Math.fround(value);
}

// Exact capacities in vertices and triangle-list indices. Emit separate vertices
// at UV seams and sharp edges. Faces wind counterclockwise when viewed from outside.
export class GeometryBuilder {
  readonly #buffers: GeometryArrays;
  #missingUVs?: Uint8Array;
  #vertexCount = 0;
  #indexCount = 0;
  #maxIndex = -1;
  readonly #min = [Infinity, Infinity, Infinity];
  readonly #max = [-Infinity, -Infinity, -Infinity];

  constructor(vertexCount: number, indexCount: number) {
    if (!Number.isInteger(vertexCount) || vertexCount < 3 || vertexCount > maxGeometryVertices ||
        !Number.isInteger(indexCount) || indexCount < 3 || indexCount > maxGeometryIndices || indexCount % 3 !== 0) {
      throw new RangeError('Invalid geometry vertex or index count');
    }
    this.#buffers = {
      vertices: new Float32Array(vertexCount * 4),
      normals: new Float32Array(vertexCount * 4),
      texcoords: new Float32Array(vertexCount * 2),
      indices: vertexCount <= 65536 ? new Uint16Array(indexCount) : new Uint32Array(indexCount),
    };
  }

  addVertex(x: number, y: number, z: number, normal: readonly number[], uv: readonly number[] | null): number {
    const { vertices, normals, texcoords } = this.#buffers;
    const i = this.#vertexCount * 4;
    if (i >= vertices.length) throw new RangeError('Geometry vertex capacity exceeded');
    if (normal.length !== 3 || (uv !== null && uv.length !== 2)) {
      throw new RangeError('Expected a normal and UV per vertex');
    }
    const nx = finiteFloat(normal[0]), ny = finiteFloat(normal[1]), nz = finiteFloat(normal[2]);
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (!length) throw new RangeError('Expected a nonzero normal');
    vertices[i] = finiteFloat(x);
    vertices[i + 1] = finiteFloat(y);
    vertices[i + 2] = finiteFloat(z);
    vertices[i + 3] = 1;
    normals[i] = nx / length;
    normals[i + 1] = ny / length;
    normals[i + 2] = nz / length;
    // The fourth normal component remains zero.
    if (uv) {
      texcoords[i / 2] = finiteFloat(uv[0]);
      texcoords[i / 2 + 1] = finiteFloat(uv[1]);
    } else {
      // Keep legacy (0,0) sampling, but distinguish missing FBX coordinates from a real origin.
      this.#missingUVs ??= new Uint8Array(vertices.length / 4);
      this.#missingUVs[this.#vertexCount] = 1;
    }
    for (let axis = 0; axis < 3; axis++) {
      const value = vertices[i + axis];
      this.#min[axis] = Math.min(this.#min[axis], value);
      this.#max[axis] = Math.max(this.#max[axis], value);
    }
    return this.#vertexCount++;
  }

  addFace(face: readonly number[]) {
    const { indices } = this.#buffers;
    if (face.length !== 3 && face.length !== 4) throw new RangeError('Expected a triangle or quad');
    if (this.#indexCount + (face.length === 3 ? 3 : 6) > indices.length) {
      throw new RangeError('Geometry index capacity exceeded');
    }
    for (const index of face) {
      if (!Number.isInteger(index) || index < 0 || index >= this.#vertexCount) {
        throw new RangeError('Invalid geometry vertex index');
      }
    }
    const [a, b, c, d] = face;
    this.#maxIndex = Math.max(this.#maxIndex, a, b, c, d ?? 0);
    indices[this.#indexCount++] = a;
    indices[this.#indexCount++] = b;
    indices[this.#indexCount++] = d ?? c;
    if (face.length === 4) {
      indices[this.#indexCount++] = b;
      indices[this.#indexCount++] = c;
      indices[this.#indexCount++] = d;
    }
  }

  finish(edgeIndexCount = 0): GeometryData {
    const buffers = this.#buffers;
    if (this.#vertexCount * 4 !== buffers.vertices.length || this.#indexCount !== buffers.indices.length) {
      throw new RangeError('Incomplete geometry');
    }
    if (!Number.isInteger(edgeIndexCount) || edgeIndexCount < 0
      || edgeIndexCount > this.#indexCount || edgeIndexCount % 3) {
      throw new RangeError('Invalid edge index range');
    }
    if (this.#maxIndex <= 65535 && buffers.indices instanceof Uint32Array) {
      buffers.indices = new Uint16Array(buffers.indices);
    }
    // Both buffers are full, so subsequent writes through the builder are rejected.
    return new GeometryData(buffers, this.#min, this.#max, this.#missingUVs, edgeIndexCount);
  }
}

// Only the builder can construct a surface. Keep typed arrays private, including
// their backing stores. Upload directly into mapped memory without cloning them.
class GeometryData {
  readonly #buffers: GeometryArrays;
  readonly #missingUVs?: Uint8Array;
  readonly bounds: { readonly min: readonly number[]; readonly max: readonly number[] };
  readonly indexCount: number;
  readonly vertexCount: number;
  readonly indexFormat: GPUIndexFormat;

  constructor(buffers: GeometryArrays, min: number[], max: number[], missingUVs?: Uint8Array,
    readonly edgeIndexCount = 0) {
    this.#missingUVs = missingUVs;
    this.#buffers = buffers;
    this.bounds = Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) });
    this.indexCount = buffers.indices.length;
    this.vertexCount = buffers.vertices.length / 4;
    this.indexFormat = buffers.indices instanceof Uint16Array ? 'uint16' : 'uint32';
    Object.freeze(this);
  }

  byteLength(key: GeometryBuffer) {
    return this.#buffers[key].byteLength;
  }

  copyTo(key: GeometryBuffer, destination: ArrayBuffer) {
    const data = this.#buffers[key];
    new Uint8Array(destination).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }

  async prepareTangents() {
    const { buildTangents } = await import('./Tangents');
    return buildTangents(this.#buffers, this.#missingUVs);
  }

  computeCentroid(): Vec4 {
    const { vertices } = this.#buffers;
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < vertices.length; i += 4) {
      x += vertices[i];
      y += vertices[i + 1];
      z += vertices[i + 2];
    }
    return vec4.create(x / this.vertexCount, y / this.vertexCount, z / this.vertexCount, 1);
  }

  hitTest(origin: Vec3, ray: Vec3, first = 0, count = this.indexCount) {
    const { vertices, indices } = this.#buffers;
    const a = vec3.create(), b = vec3.create(), c = vec3.create();
    function read(position: Vec3, index: number) {
      const offset = index * 4;
      position[0] = vertices[offset];
      position[1] = vertices[offset + 1];
      position[2] = vertices[offset + 2];
    }
    let nearest = Infinity;
    for (let i = first; i < first + count; i += 3) {
      read(a, indices[i]);
      read(b, indices[i + 1]);
      read(c, indices[i + 2]);
      const result = intersectTriangle(origin, ray, a, b, c);
      if (result && result[0] >= 0 && result[0] < nearest) nearest = result[0];
    }
    return Number.isFinite(nearest) ? { point: vec4.addScaled(origin, ray, nearest), t: nearest } : null;
  }
}

export type { GeometryData };
