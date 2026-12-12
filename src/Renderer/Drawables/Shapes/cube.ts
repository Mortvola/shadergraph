import SurfaceMesh from '../SurfaceMesh';

export function cube() {
  const mesh = new SurfaceMesh();
  const half = 0.5;
  // Each face has its own vertices for flat normals and a full UV square.
  const faces = [
    { normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
    { normal: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] },
    { normal: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] },
    { normal: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] },
    { normal: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] },
    { normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] },
  ];
  const uv = [[0, 0], [0, 1], [1, 1], [1, 0]];

  for (const { normal, right, up } of faces) {
    const vertices = uv.map(([u, v]) => {
      const [x, y, z] = normal.map((axis, index) =>
        half * (axis + (2 * u - 1) * right[index] + (1 - 2 * v) * up[index]),
      );
      return mesh.addVertex(x, y, z, normal, [u, v]);
    });
    mesh.addFace(vertices);
  }
  return mesh;
}
