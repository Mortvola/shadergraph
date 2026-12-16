import MaterialRuntime from './Materials/MaterialRuntime';

// One per expanded cube. Only a material change needs a new render binding.
export default class CubeRuntime {
  readonly material = new MaterialRuntime('Cube');
  private id: number | undefined;
  private shadows: boolean;
  private target?: { castShadows: boolean };
  onMaterialChange?: () => void;

  constructor(materialId: number | undefined, castShadows: boolean) {
    this.id = materialId || undefined;
    this.shadows = castShadows;
  }

  get materialId() {
    return this.id;
  }

  set materialId(value: number | undefined) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > 2147483647)) {
      throw new RangeError('Invalid cube material ID');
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
  }

  bindDrawable(target?: { castShadows: boolean }) {
    this.target = target;
    if (target) target.castShadows = this.shadows;
  }
}
