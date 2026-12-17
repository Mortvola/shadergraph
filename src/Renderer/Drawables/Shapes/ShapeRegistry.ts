import { shapes } from './ShapeDefinitions';

export { shapes };
export type MeshShape = keyof typeof shapes;
export type MeshGeometry = {
  [K in MeshShape]: { -readonly [F in keyof typeof shapes[K]['defaults']]: typeof shapes[K]['defaults'][F] }
}[MeshShape];

export function shapeDefinition(type: MeshShape) {
  if (typeof type !== 'string' || !Object.hasOwn(shapes, type)) {
    throw new TypeError('Unsupported mesh geometry type');
  }
  return shapes[type];
}

export function resolveGeometry(input: Readonly<MeshGeometry>) {
  return shapeDefinition(input.type).resolve(input);
}

export function buildGeometry(input: Readonly<MeshGeometry>) {
  return shapeDefinition(input.type).build(input);
}
