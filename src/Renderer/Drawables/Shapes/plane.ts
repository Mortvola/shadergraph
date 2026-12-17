import { GeometryBuilder } from '../Geometry';

export const plane = (width: number, height: number) => {
  const x = Math.fround(width / 2);
  const y = Math.fround(height / 2);
  if (!(x > 0 && y > 0 && Number.isFinite(x) && Number.isFinite(y))) {
    throw new RangeError('Expected positive finite plane dimensions');
  }
  const mesh = new GeometryBuilder(4, 6);

  mesh.addVertex(-x, y, 0, [0, 0, 1], [0, 0]);
  mesh.addVertex(-x, -y, 0, [0, 0, 1], [0, 1]);
  mesh.addVertex(x, -y, 0.0, [0, 0, 1], [1, 1]);
  mesh.addVertex(x, y, 0, [0, 0, 1], [1, 0]);

  mesh.addFace([0, 1, 2, 3]);

  return mesh.finish();
}
