import type { MeshGeometry, MeshSettings } from '../Properties/Mesh';
import { resolveGeometry } from './Drawables/Shapes/ShapeRegistry';
import MeshPlacementRuntime from './MeshPlacementRuntime';

export default class MeshRuntime extends MeshPlacementRuntime {
  private current: ReturnType<typeof resolveGeometry>;
  private edgeId?: number;
  onGeometryChange?: () => void;

  constructor(settings: MeshSettings) {
    super('Mesh', settings.materialId, settings.castShadows);
    this.current = resolveGeometry(settings.geometry);
    this.edgeId = settings.edgeMaterialId || undefined;
  }

  get edgeMaterialId() {
    const { type } = this.geometry;
    return type === 'extrusion' || type === 'sweep' ? this.edgeId : undefined;
  }

  get edgeOnly() {
    const shape = this.geometry;
    return !!this.edgeMaterialId && 'capTop' in shape && !shape.capTop && !shape.capBottom;
  }

  set edgeMaterialId(id: number | undefined) {
    if (this.edgeId === (id || undefined)) return;
    this.edgeId = id || undefined;
    if (this.geometry.type === 'extrusion' || this.geometry.type === 'sweep') this.onGeometryChange?.();
  }

  get geometry() { return this.current.geometry; }

  setGeometry(geometry: MeshGeometry) {
    const next = resolveGeometry(geometry);
    if (this.current.key === next.key) return;
    this.current = next;
    this.onGeometryChange?.();
  }
}
