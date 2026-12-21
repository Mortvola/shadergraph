import { GeometryBuilder } from '../Geometry';
import { planExtrusion, type ExtrusionDefinition, type planPerimeter } from './ExtrusionDefinition';
import { planSweep, type SweepDefinition } from './SweepDefinition';

export function extrusion(input: ExtrusionDefinition) {
  const plan = planExtrusion(input);
  return buildSurface({
    ...plan, bottomFaces: input.capBottom ? plan.triangles : [], topFaces: input.capTop ? plan.triangles : [],
    smooth: plan.points.map(p => p.t !== 0), u: distance => distance,
  });
}

export function sweep(input: SweepDefinition) {
  return buildSurface(planSweep(input));
}

type SurfacePlan = ReturnType<typeof planPerimeter> & Pick<ReturnType<typeof planSweep>, 'capUV' | 'edgeUV'> & {
  rows: (ReturnType<typeof planExtrusion>['rows'][number] & { split?: boolean })[];
  smooth: boolean[];
  u: (distance: number) => number;
  bottomFaces: number[][];
  topFaces: number[][];
};

function buildSurface({ rows, points, position, normals, miters, sign, perimeter, smooth, u,
  bottomFaces, topFaces, capUV, edgeUV }: SurfacePlan) {
  const n = points.length;
  // Split the seam even when its normals match. Hard section rows share
  // position and UV but start a new strip with a different normal.
  const columns = n + smooth.filter((shared, i) => !i || !shared).length;
  const strips = rows.filter(row => !row.split).length - 1;
  const ends = Number(!!bottomFaces.length) + Number(!!topFaces.length);
  const builder = new GeometryBuilder(columns * rows.length + n * ends,
    n * 6 * strips + (topFaces.length + bottomFaces.length) * 3);

  function column(index: number, face: number, distance: number) {
    const normal = smooth[index] ? miters[index] : normals[face];
    const length = Math.hypot(normal.x, normal.z);
    let last = 0;
    for (const row of rows) {
      const p = position(index, row.inset);
      const scale = row.horizontal / length;
      last = builder.addVertex(p.x, row.y, p.z, [normal.x * scale, row.vertical, normal.z * scale],
        edgeUV(u(distance), row.v));
    }
    return last + 1 - rows.length;
  }

  let start = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (!i || !smooth[i]) start = column(i, i, points[i].distance);
    const end = column(j, i, j ? points[j].distance : perimeter);
    for (let k = 1; k < rows.length; k++) {
      if (rows[k].split) continue;
      const quad = [start + k - 1, start + k, end + k, end + k - 1];
      builder.addFace(sign > 0 ? quad : quad.reverse());
    }
    start = end;
  }

  function cap(top: boolean) {
    const row = rows[top ? rows.length - 1 : 0];
    const ids = points.map((_, i) => {
      const { x, z } = position(i, row.inset);
      return builder.addVertex(x, row.y, z, [0, top ? 1 : -1, 0], capUV(x, z));
    });
    for (const [a, b, c] of top ? topFaces : bottomFaces) {
      builder.addFace(top ? [ids[a], ids[c], ids[b]] : [ids[a], ids[b], ids[c]]);
    }
  }
  if (bottomFaces.length) cap(false);
  if (topFaces.length) cap(true);
  return builder.finish(n * 6 * strips);
}
