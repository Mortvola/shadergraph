import { generateTangents } from 'mikktspace';
import { maxGeometryVertices, type GeometryArrays } from './Geometry';

export type TangentGeometry = {
  // XYZ points along +U. W orients cross(normal, tangent) toward +V. Zero disables perturbation.
  tangents: Float32Array;
  split?: GeometryArrays;
};

function usableFace(data: GeometryArrays, offset: number, missing?: Uint8Array) {
  const { indices, vertices: p, texcoords: uv } = data;
  const a = indices[offset], b = indices[offset + 1], c = indices[offset + 2];
  if (missing && (missing[a] || missing[b] || missing[c])) return false;
  const u = uv[b * 2] - uv[a * 2], v = uv[b * 2 + 1] - uv[a * 2 + 1];
  const s = uv[c * 2] - uv[a * 2], t = uv[c * 2 + 1] - uv[a * 2 + 1];
  // Relative thresholds preserve small, well-conditioned UV islands and tiny geometry.
  const det = u * t - v * s;
  if (det * det <= 1e-14 * (u * u + v * v) * (s * s + t * t)) return false;
  const x = p[b * 4] - p[a * 4], y = p[b * 4 + 1] - p[a * 4 + 1], z = p[b * 4 + 2] - p[a * 4 + 2];
  const i = p[c * 4] - p[a * 4], j = p[c * 4 + 1] - p[a * 4 + 1], k = p[c * 4 + 2] - p[a * 4 + 2];
  const area2 = (y * k - z * j) ** 2 + (z * i - x * k) ** 2 + (x * j - y * i) ** 2;
  return area2 > 1e-14 * (x * x + y * y + z * z) * (i * i + j * j + k * k);
}

function validFrame(t: Float32Array, i: number, n: Float32Array, j: number) {
  const x = t[i], y = t[i + 1], z = t[i + 2];
  return Math.abs(t[i + 3]) === 1 && Math.abs(x * x + y * y + z * z - 1) < 0.001 &&
    Math.abs(x * n[j] + y * n[j + 1] + z * n[j + 2]) < 0.001;
}

// MikkTSpace consumes triangle corners. Exclude invalid faces before averaging and give
// all three corners the same fallback so a neighboring valid frame cannot bleed across.
export function buildTangents(data: GeometryArrays, missing?: Uint8Array): TangentGeometry {
  const { indices, vertices, normals, texcoords } = data;
  const valid = new Uint8Array(indices.length / 3);
  let count = 0;
  for (let i = 0; i < indices.length; i += 3) {
    if (!usableFace(data, i, missing)) continue;
    valid[i / 3] = 1;
    count += 3;
  }
  if (!count) return { tangents: new Float32Array(vertices.length) };

  const p = new Float32Array(count * 3);
  const n = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let cursor = 0;
  for (let i = 0; i < indices.length; i += 3) {
    if (!valid[i / 3]) continue;
    for (let j = i; j < i + 3; j++, cursor++) {
      const v = indices[j];
      for (let axis = 0; axis < 3; axis++) {
        p[cursor * 3 + axis] = vertices[v * 4 + axis];
        n[cursor * 3 + axis] = normals[v * 4 + axis];
      }
      uv[cursor * 2] = texcoords[v * 2];
      uv[cursor * 2 + 1] = texcoords[v * 2 + 1];
    }
  }
  const frames = generateTangents(p, n, uv);
  if (frames.length !== count * 4) throw new Error('Incomplete MikkTSpace output');
  cursor = 0;
  for (let i = 0; i < valid.length; i++) {
    if (!valid[i]) continue;
    for (let j = 0; j < 3; j++) {
      if (!validFrame(frames, cursor + j * 4, normals, indices[i * 3 + j] * 4)) {
        frames.fill(0, cursor, cursor + 12);
        break;
      }
    }
    cursor += 12;
  }
  return reindex(data, frames, valid);
}

function sameFrame(a: ArrayLike<number>, i: number, b: Float32Array, j: number) {
  return a[i] === b[j] && a[i + 1] === b[j + 1] && a[i + 2] === b[j + 2] && a[i + 3] === b[j + 3];
}

// Preserve the original index stream whenever possible. Never weld across an existing
// seam. Only duplicate a vertex if MikkTSpace assigned distinct frames to its corners.
function reindex(data: GeometryArrays, frames: Float32Array, valid: Uint8Array): TangentGeometry {
  const { indices, vertices } = data;
  const vertexCount = vertices.length / 4;
  const tangents = new Float32Array(vertices.length);
  const assigned = new Uint8Array(vertexCount);
  const splits = new Map<number, number[]>();
  const copies: number[] = [];
  const extras: number[] = [];
  let remapped: Uint32Array | undefined;
  const fallback = new Float32Array(4);
  let cursor = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    const t = valid[Math.floor(i / 3)] ? frames : fallback;
    const k = t === frames ? cursor : 0;
    if (t === frames) cursor += 4;
    if (!assigned[v]) {
      for (let j = 0; j < 4; j++) tangents[v * 4 + j] = t[k + j];
      assigned[v] = 1;
      continue;
    }
    if (sameFrame(tangents, v * 4, t, k)) continue;
    const group = splits.get(v) ?? [];
    let copy = group.find(index => sameFrame(extras, index * 4, t, k));
    if (copy === undefined) {
      if (vertexCount + copies.length >= maxGeometryVertices) {
        throw new RangeError('Tangent split exceeds vertex limit');
      }
      copy = copies.length;
      group.push(copy);
      splits.set(v, group);
      copies.push(v);
      extras.push(t[k], t[k + 1], t[k + 2], t[k + 3]);
    }
    remapped ??= new Uint32Array(indices);
    remapped[i] = vertexCount + copy;
  }
  if (!remapped) return { tangents };

  function expand(source: Float32Array, width: number) {
    const dest = new Float32Array(source.length + copies.length * width);
    dest.set(source);
    copies.forEach((v, i) => {
      for (let j = 0; j < width; j++) dest[source.length + i * width + j] = source[v * width + j];
    });
    return dest;
  }
  const expanded = new Float32Array(tangents.length + copies.length * 4);
  expanded.set(tangents);
  expanded.set(extras, tangents.length);
  return {
    tangents: expanded,
    split: {
      vertices: expand(vertices, 4), normals: expand(data.normals, 4), texcoords: expand(data.texcoords, 2),
      indices: vertexCount + copies.length <= 65536 ? new Uint16Array(remapped) : remapped,
    },
  };
}
