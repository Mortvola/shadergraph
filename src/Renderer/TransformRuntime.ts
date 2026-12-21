import type { Position, PositionPreview } from '../Animation/AnimationPlayer';
import type { TransformPropsDescriptor } from '../Scene/Types/Types';
import type { TransformPropsInterface } from './Types';
import type RenderNode from './Drawables/SceneNodes/RenderNode';

// Local transforms feed float32 render matrices. Validate the complete vector
// before touching the live coordinates or invalidating derived matrices.
const maxFloat = 3.4028234663852886e38;

function checkCoordinate(value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > maxFloat) throw new RangeError('Invalid transform coordinate');
}

function translated(current: number, delta: number) {
  checkCoordinate(delta);
  const next = current + delta;
  if (Math.abs(next) > maxFloat) throw new RangeError('Invalid translation');
  return next;
}

function checkVector(x: number, y: number, z: number) {
  checkCoordinate(x);
  checkCoordinate(y);
  checkCoordinate(z);
}

type TransformPreview = Omit<PositionPreview, 'beginDrag'>;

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
  private preview?: TransformPreview;
  private moved = false;
  private syncing = false;

  get isStatic() { return this.node.isStatic; }

  private refreshMobility() {
    const pose = this.preview;
    const bound = pose && ((pose.position && pose.positionMask !== 0) || (pose.rotation && pose.rotationMask !== 0)
      || (pose.scale && pose.scaleMask !== 0));
    this.node.setTransformMoving(this.moved || !!bound);
  }

  // Runtime writes remain movable until a complete authored restore, even if
  // a script moves back or a sparse editor edit arrives in the same session.
  private movedAtRuntime() {
    if (this.syncing || this.moved) return;
    this.moved = true;
    this.node.setTransformMoving(true);
  }

  syncAuthored(props?: TransformPropsInterface, patch?: TransformPropsDescriptor) {
    this.syncing = true;
    try {
      if (!patch || patch.enabled !== undefined) this.enabled = props?.enabled.get() ?? true;
      if (!patch || patch.translate) {
        const v = props?.translate.get();
        this.setPosition(v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? 0);
      }
      if (!patch || patch.rotate) {
        const v = props?.rotate.get();
        this.setRotation(v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? 0);
      }
      if (!patch || patch.scale) {
        const v = props?.scale.get();
        this.setScale(v?.[0] ?? 1, v?.[1] ?? 1, v?.[2] ?? 1);
      }
      if (!patch || patch.static !== undefined) this.node.setStatic(props?.static.get() ?? false);
      if (!patch && this.moved) {
        this.moved = false;
        this.refreshMobility();
      }
    } finally {
      this.syncing = false;
    }
  }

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
    if (typeof value !== 'boolean') throw new TypeError('Expected boolean activation');
    this.localEnabled = value;
    this.applyEnabled();
  }

  setPosition(x: number, y: number, z: number) {
    checkVector(x, y, z);
    if (this.offset[0] === x && this.offset[1] === y && this.offset[2] === z) return;
    this.movedAtRuntime();
    this.offset[0] = x;
    this.offset[1] = y;
    this.offset[2] = z;
    if (!this.positionDirty) this.applyPosition();
  }

  translateBy(x: number, y: number, z: number) {
    if (x === 0 && y === 0 && z === 0) return;
    const offset = this.offset;
    const nextX = x === 0 ? offset[0] : translated(offset[0], x);
    const nextY = y === 0 ? offset[1] : translated(offset[1], y);
    const nextZ = z === 0 ? offset[2] : translated(offset[2], z);
    this.movedAtRuntime();
    if (x !== 0) offset[0] = nextX;
    if (y !== 0) offset[1] = nextY;
    if (z !== 0) offset[2] = nextZ;
    if (!this.positionDirty) this.applyPosition();
  }

  setRotation(x: number, y: number, z: number) {
    checkVector(x, y, z);
    if (this.angles[0] === x && this.angles[1] === y && this.angles[2] === z) return;
    this.movedAtRuntime();
    this.angles[0] = x;
    this.angles[1] = y;
    this.angles[2] = z;
    this.applyRotation();
  }

  setScale(x: number, y: number, z: number) {
    checkVector(x, y, z);
    if (this.factors[0] === x && this.factors[1] === y && this.factors[2] === z) return;
    this.movedAtRuntime();
    this.factors[0] = x;
    this.factors[1] = y;
    this.factors[2] = z;
    this.applyScale();
  }

  // A pose preview owns only the sampled Transform. Animation may replace it at any time.
  beginPosePreview() {
    if (this.preview) return;
    const position: Position = [this.offset[0], this.offset[1], this.offset[2]];
    const rotation: Position = [this.angles[0], this.angles[1], this.angles[2]];
    const pose = { position, rotation };
    this.setPreview(pose);
    const current = () => this.preview === pose;
    return {
      current,
      update: (translate: Position, rotate: Position) => {
        if (!current()) return false;
        checkVector(...translate);
        checkVector(...rotate);
        for (let i = 0; i < 3; i++) {
          position[i] = translate[i];
          rotation[i] = rotate[i];
        }
        this.applyPosition();
        this.applyRotation();
        return true;
      },
      release: () => {
        if (current()) this.setPreview();
      },
    };
  }

  setPreview(preview?: TransformPreview) {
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
    if (previous !== preview) this.refreshMobility();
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
