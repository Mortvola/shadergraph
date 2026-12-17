import MeshPlacementRuntime from './MeshPlacementRuntime';

export default class CubeRuntime extends MeshPlacementRuntime {
  constructor(materialId: number | undefined, castShadows: boolean) {
    super('Cube', materialId, castShadows);
  }
}
