import type { PositionPreview } from '../Animation/AnimationPlayer';
import type RenderNode from './Drawables/SceneNodes/RenderNode';

// Live local coordinates are independent of both authoring and the sampled pose.
// Each mask uses bits 0, 1 and 2 for X, Y and Z respectively.
export default class TransformRuntime {
  private readonly offset = [0, 0, 0];
  // Repeated writes before a world query only touch the live vector.
  positionDirty = true;
  private sampledPosition?: number[];
  private readonly angles = [0, 0, 0];
  private readonly factors = [1, 1, 1];
  private localEnabled = true;
  private preview?: PositionPreview;

  constructor(private readonly node: RenderNode) {
    node.bindPosition(this.offset, this);
  }

  get position(): readonly number[] { return this.offset; }
  get rotation(): readonly number[] { return this.angles; }
  get scale(): readonly number[] { return this.factors; }
  get worldMatrix() { return this.node.transform as Readonly<typeof this.node.transform>; }
  get worldInverse() {
    return this.node.invertible ? this.node.inverseTransform as Readonly<typeof this.node.inverseTransform> : undefined;
  }
  get active() { return this.node.active; }
  get enabled() { return this.localEnabled; }
  set enabled(value: boolean) {
    this.localEnabled = value;
    this.applyEnabled();
  }

  setPosition(x: number, y: number, z: number) {
    if (this.offset[0] === x && this.offset[1] === y && this.offset[2] === z) return;
    this.offset[0] = x;
    this.offset[1] = y;
    this.offset[2] = z;
    if (!this.positionDirty) this.applyPosition();
  }

  translateBy(x: number, y: number, z: number) {
    if (x === 0 && y === 0 && z === 0) return;
    if (x !== 0) this.offset[0] += x;
    if (y !== 0) this.offset[1] += y;
    if (z !== 0) this.offset[2] += z;
    if (!this.positionDirty) this.applyPosition();
  }

  setRotation(x: number, y: number, z: number) {
    this.angles[0] = x;
    this.angles[1] = y;
    this.angles[2] = z;
    this.applyRotation();
  }

  setScale(x: number, y: number, z: number) {
    this.factors[0] = x;
    this.factors[1] = y;
    this.factors[2] = z;
    this.applyScale();
  }

  setPreview(preview?: PositionPreview) {
    const previous = this.preview;
    this.preview = preview;
    const animated = preview?.position && preview.positionMask !== 0;
    const wasAnimated = previous?.position && previous.positionMask !== 0;
    if (animated) {
      if (!wasAnimated) {
        this.positionDirty = false;
        this.node.bindPosition(this.sampledPosition ??= [0, 0, 0]);
      }
      this.applyPosition();
    } else if (wasAnimated) this.node.bindPosition(this.offset, this);
    if (preview?.rotation || previous?.rotation) this.applyRotation();
    if (preview?.scale || previous?.scale) this.applyScale();
    if (preview?.components?.enabled || previous?.components?.enabled) this.applyEnabled();
  }

  private applyEnabled() {
    const enabled = this.preview?.components?.enabled?.[0];
    this.node.enabled = enabled === undefined ? this.localEnabled : !!enabled;
  }

  private applyPosition() {
    if (!this.preview || this.preview.positionMask === 0) {
      this.positionDirty = true;
      this.node.positionChanged();
      return;
    }
    const v = this.offset;
    const p = this.preview.position;
    const mask = this.preview.positionMask ?? 7;
    this.node.setPosition(mask & 1 ? p[0] : v[0], mask & 2 ? p[1] : v[1], mask & 4 ? p[2] : v[2]);
  }

  private applyRotation() {
    const v = this.angles;
    const p = this.preview?.rotation;
    const mask = this.preview?.rotationMask ?? 7;
    this.node.setFromAngles(p && mask & 1 ? p[0] : v[0], p && mask & 2 ? p[1] : v[1], p && mask & 4 ? p[2] : v[2]);
  }

  private applyScale() {
    const v = this.factors;
    const p = this.preview?.scale;
    const mask = this.preview?.scaleMask ?? 7;
    this.node.setScale(p && mask & 1 ? p[0] : v[0], p && mask & 2 ? p[1] : v[1], p && mask & 4 ? p[2] : v[2]);
  }
}
