import type { Quat, Vec3 } from 'wgpu-matrix';
import type { GeometryData } from '../Renderer/Drawables/Geometry';

export interface FbxNodeInterface {
  name: string;

  scale: Vec3;

  translate: Vec3;

  qRotate: Quat;

  angles: number[];
}

export interface FbxGeometryNodeInterface extends FbxNodeInterface {
  readonly mesh: GeometryData;
}

export interface FbxContainerNodeInterface extends FbxNodeInterface {
  nodes: FbxNodeInterface[];
}

export const isFbxContainerNode = (r: unknown): r is FbxContainerNodeInterface => (
  (r as FbxContainerNodeInterface).nodes !== undefined
)

export const isFbxGeometryNode = (r: unknown): r is FbxGeometryNodeInterface => (
  (r as FbxGeometryNodeInterface).mesh !== undefined
)
