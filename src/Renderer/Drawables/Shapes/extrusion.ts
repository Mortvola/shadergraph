import { GeometryBuilder } from '../Geometry';
import { planExtrusion, type ExtrusionDefinition } from './ExtrusionDefinition';

export function extrusion(input: ExtrusionDefinition) {
  const { rows, points, position, normals, miters, triangles, sign, perimeter, ends } = planExtrusion(input);
  const n = points.length;
  // Share each curve's interior samples. Split columns at authored knots
  // for distinct face normals and at knot zero for the side UV seam.
  const columns = n + input.outline.length;
  const builder = new GeometryBuilder(columns * rows.length + n * ends,
    n * 6 * (rows.length - 1) + ends * triangles.length * 3);

  function column(index: number, face: number, distance: number) {
    const normal = points[index].t === 0 ? normals[face] : miters[index];
    const length = Math.hypot(normal.x, normal.z);
    let last = 0;
    for (const row of rows) {
      const p = position(index, row.inset);
      const scale = row.horizontal / length;
      last = builder.addVertex(p.x, row.y, p.z, [normal.x * scale, row.vertical, normal.z * scale],
        [distance, row.v]);
    }
    return last + 1 - rows.length;
  }

  let start = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (points[i].t === 0) start = column(i, i, points[i].distance);
    const end = column(j, i, j ? points[j].distance : perimeter);
    for (let k = 1; k < rows.length; k++) {
      const quad = [start + k - 1, start + k, end + k, end + k - 1];
      builder.addFace(sign > 0 ? quad : quad.reverse());
    }
    start = end;
  }

  function cap(top: boolean) {
    const row = rows[top ? rows.length - 1 : 0];
    const ids = points.map((_, i) => {
      const { x, z } = position(i, row.inset);
      return builder.addVertex(x, row.y, z, [0, top ? 1 : -1, 0], [x, z]);
    });
    for (const [a, b, c] of triangles) {
      builder.addFace(top ? [ids[a], ids[c], ids[b]] : [ids[a], ids[b], ids[c]]);
    }
  }
  if (input.capBottom) cap(false);
  if (input.capTop) cap(true);
  return builder.finish();
}
