import { GeometryBuilder } from '../Renderer/Drawables/Geometry';

interface PolygonData {
  positions: readonly number[];
  polygonIndices: readonly number[];
  normals?: readonly number[];
  uv?: readonly number[];
  uvIndices?: readonly number[];
}

function positionOffset(index: number) {
  // FBX stores the last index of each polygon as -(index + 1).
  return 3 * (index < 0 ? -index - 1 : index);
}

function faceNormal(positions: readonly number[], indices: readonly number[], start: number, end: number) {
  const a = positionOffset(indices[start]);
  for (let i = start + 1; i < end; i++) {
    const b = positionOffset(indices[i]), c = positionOffset(indices[i + 1]);
    const u = positions[b] - positions[a], v = positions[b + 1] - positions[a + 1];
    const w = positions[b + 2] - positions[a + 2];
    const x = positions[c] - positions[a], y = positions[c + 1] - positions[a + 1];
    const z = positions[c + 2] - positions[a + 2];
    const nx = v * z - w * y, ny = w * x - u * z, nz = u * y - v * x;
    const length = Math.hypot(nx, ny, nz);
    if (length > 0) return [nx / length, ny / length, nz / length];
  }
  throw new RangeError('Cannot infer a normal for a degenerate FBX polygon');
}

export function buildFbxGeometry({ positions, polygonIndices, normals, uv, uvIndices }: PolygonData) {
  if (positions.length % 3 !== 0) throw new RangeError('Incomplete FBX position');
  let start = 0, vertexCount = 0, indexCount = 0, skipped = 0;
  for (let i = 0; i < polygonIndices.length; i++) {
    const index = polygonIndices[i];
    if (!Number.isInteger(index) || positionOffset(index) >= positions.length) {
      throw new RangeError('Invalid FBX position index');
    }
    if (index >= 0) continue;
    const size = i - start + 1;
    if (size < 3) throw new RangeError('Incomplete FBX polygon');
    // Preserve supported faces of mixed models without guessing triangulation for concave n-gons.
    if (size > 4) skipped++;
    else {
      vertexCount += size;
      indexCount += size === 3 ? 3 : 6;
    }
    start = i + 1;
  }
  if (start !== polygonIndices.length) throw new RangeError('Unterminated FBX polygon');
  if (skipped) console.warn('Skipped unsupported FBX polygons with more than four vertices', skipped);
  if (!vertexCount) return undefined;

  const builder = new GeometryBuilder(vertexCount, indexCount);
  const face: number[] = [];
  const normal = [0, 0, 0], texcoord = [0, 0];
  start = 0;
  for (let end = 0; end < polygonIndices.length; end++) {
    if (polygonIndices[end] >= 0) continue;
    const first = start;
    start = end + 1;
    if (end - first >= 4) continue;
    face.length = 0;
    let fallback: number[] | undefined;
    for (let i = first; i <= end; i++) {
      const offset = positionOffset(polygonIndices[i]);
      normal[0] = normals?.[3 * i] ?? 0;
      normal[1] = normals?.[3 * i + 1] ?? 0;
      normal[2] = normals?.[3 * i + 2] ?? 0;
      const hasNormal = normals && normals.length >= 3 * i + 3 && normal.some(n => n !== 0);
      const direction = hasNormal ? normal : (fallback ??= faceNormal(positions, polygonIndices, first, end));
      const index = uvIndices?.[i];
      if (uv && index !== undefined && Number.isInteger(index) && index >= 0 && 2 * index + 1 < uv.length) {
        texcoord[0] = uv[2 * index];
        texcoord[1] = uv[2 * index + 1];
      } else {
        texcoord[0] = texcoord[1] = 0;
      }
      face.push(builder.addVertex(positions[offset], positions[offset + 1], positions[offset + 2],
        direction, texcoord));
    }
    builder.addFace(face);
  }
  return builder.finish();
}
