import type { MeshGeometry, MeshSettings } from '../Properties/Mesh';
import { resolveBoxDefinition } from './Drawables/Shapes/BoxDefinition';
import MeshPlacementRuntime from './MeshPlacementRuntime';

// No editor properties or GPU handles in the effective definition. Zero-radius
// boxes share the same geometry at every valid segment count.
function effectiveGeometry(geometry: MeshGeometry): Readonly<MeshGeometry> {
  if (geometry.type !== 'box') throw new TypeError('Unsupported mesh geometry');
  const { bevelRadius } = resolveBoxDefinition(geometry);
  return Object.freeze({ ...geometry, bevelRadius, bevelSegments: bevelRadius ? geometry.bevelSegments : 1 });
}

export default class MeshRuntime extends MeshPlacementRuntime {
  private current: Readonly<MeshGeometry>;
  onGeometryChange?: () => void;

  constructor(settings: MeshSettings) {
    super('Mesh', settings.materialId, settings.castShadows);
    this.current = effectiveGeometry(settings.geometry);
  }

  get geometry() { return this.current; }

  setGeometry(geometry: MeshGeometry) {
    const next = effectiveGeometry(geometry);
    const old = this.current;
    if (old.type === next.type && old.width === next.width && old.height === next.height
      && old.depth === next.depth && old.bevelRadius === next.bevelRadius && old.bevelSegments === next.bevelSegments) {
      return;
    }
    this.current = next;
    this.onGeometryChange?.();
  }
}
