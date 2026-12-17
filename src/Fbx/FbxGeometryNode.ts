import type { GeometryData } from '../Renderer/Drawables/Geometry';
import FbxNode from './FbxNode';
import type { FbxGeometryNodeInterface } from './types';

class FbxGeometryNode extends FbxNode implements FbxGeometryNodeInterface {
  constructor(readonly mesh: GeometryData) {
    super();
  }
}

export default FbxGeometryNode;
