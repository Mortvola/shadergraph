import MaterialRuntime from './Materials/MaterialRuntime';

// Shared placement state, independent of geometry generation and GPU resource ownership.
export default abstract class MeshPlacementRuntime {
  readonly material: MaterialRuntime;
  private id: number | undefined;
  private shadows: boolean;
  private edge?: { castShadows: boolean };
  private target?: { castShadows: boolean };
  onMaterialChange?: () => void;

  protected constructor(slot: 'Cube' | 'Mesh', materialId: number | undefined, castShadows: boolean) {
    this.material = new MaterialRuntime(slot);
    this.id = materialId || undefined;
    this.shadows = castShadows;
  }

  get materialId() {
    return this.id;
  }

  set materialId(value: number | undefined) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > 2147483647)) {
      throw new RangeError('Invalid material ID');
    }
    // Zero distinguishes an explicit default in storage. Both defaults render identically.
    const id = value || undefined;
    if (this.id === id) return;
    this.material.clear();
    this.id = id;
    this.onMaterialChange?.();
  }

  get castShadows() {
    return this.shadows;
  }

  set castShadows(value: boolean) {
    if (typeof value !== 'boolean') throw new TypeError('Expected boolean shadow flag');
    if (this.shadows === value) return;
    this.shadows = value;
    if (this.target) this.target.castShadows = value;
    if (this.edge) this.edge.castShadows = value;
  }

  bindDrawable(target?: { castShadows: boolean }, edge?: { castShadows: boolean }) {
    this.edge = edge;
    if (edge) edge.castShadows = this.shadows;
    this.target = target;
    if (target) target.castShadows = this.shadows;
  }
}
