import type { MeshGeometry, MeshSettings } from '../Properties/Mesh';
import { resolveGeometry } from './Drawables/Shapes/ShapeRegistry';
import MeshPlacementRuntime from './MeshPlacementRuntime';

export default class MeshRuntime extends MeshPlacementRuntime {
  private current: ReturnType<typeof resolveGeometry>;
  onGeometryChange?: () => void;

  constructor(settings: MeshSettings) {
    super('Mesh', settings.materialId, settings.castShadows);
    this.current = resolveGeometry(settings.geometry);
  }

  get geometry() { return this.current.geometry; }

  setGeometry(geometry: MeshGeometry) {
    const next = resolveGeometry(geometry);
    if (this.current.key === next.key) return;
    this.current = next;
    this.onGeometryChange?.();
  }
}
