import type { Mat4, Quat, RotationOrder, Vec4} from 'wgpu-matrix';
import { mat4, quat, vec3 } from 'wgpu-matrix';
import type DrawableInterface from '../DrawableInterface';
import type { RenderNodeInterface, SceneGraphInterface} from '../../Types';
import { isDrawableComponent } from './utils';
import type Component from '../Component';
import { getEulerAngles } from '../../Math';

export type HitTestResult = {
  drawable: DrawableInterface,
  node: RenderNode,
  t: number,
  point: Vec4,
}

const identity = mat4.identity();
const rotationOrder: RotationOrder = 'xyz';

class RenderNode implements RenderNodeInterface {
  nodes: RenderNodeInterface[] = [];

  parentNode: RenderNodeInterface | null = null;

  // Static is a placement choice. Only actual or bound motion crosses an
  // unchecked grouping node. Authored pose edits still use worldRevision.
  private fixedLocal = false;
  private movingLocal = false;
  private movingWorld = false;
  private transformBound = false;

  get isStatic() { return this.fixedLocal && !this.movingWorld; }
  get hasWorldMotion() { return this.movingWorld; }

  setStatic(value: boolean) {
    if (this.fixedLocal === value) return;
    this.fixedLocal = value;
    this.onIndirectChange?.();
  }

  setTransformMoving(moving: boolean) {
    if (this.movingLocal === moving) return;
    this.movingLocal = moving;
    this.refreshMobility();
  }

  setTransformBound(bound: boolean) {
    if (this.transformBound === bound) return;
    this.transformBound = bound;
    this.refreshMobility();
  }

  refreshMobility() {
    const moving = this.movingLocal || this.transformBound || (this.parentNode?.hasWorldMotion ?? false);
    if (moving === this.movingWorld) return;
    this.movingWorld = moving;
    this.onIndirectChange?.();
    for (const child of this.nodes) child.refreshMobility();
  }

  private localEnabled = true;
  onIndirectChange?: () => void;
  onEnabledChange?: () => void;

  get enabled() { return this.localEnabled; }
  set enabled(value: boolean) {
    if (value === this.localEnabled) return;
    this.localEnabled = value;
    this.onIndirectChange?.();
    this.onEnabledChange?.();
  }

  get active(): boolean {
    return this.enabled && (this.parentNode?.active ?? true);
  }

  components: Set<Component> = new Set();

  name = '';

  private readonly world = mat4.identity();
  private readonly inverse = mat4.identity();
  private validInverse = true;
  private dirty = true;
  private branchDirty = true;
  // A dirty branch with no queued children needs a full walk (initialization,
  // parent motion or topology change). Keep sparse queues across frames.
  private pendingChildren?: (RenderNodeInterface | undefined)[];
  private pendingCount = 0;
  private revision = 0;
  private readonly postTransforms: Mat4[] = [];

  private positionSource?: { positionDirty: boolean };
  private translation = [0, 0, 0];
  private readonly scaling = vec3.create(1, 1, 1);
  private readonly rotation = quat.identity();
  private readonly euler = [0, 0, 0];
  sceneGraph: SceneGraphInterface | null = null;

  // Particle billboards compose their final matrices explicitly during presentation.
  constructor(private readonly manual = false) {}

  get translate(): readonly number[] { return this.translation; }
  get scale() { return this.scaling as Readonly<typeof this.scaling>; }
  get qRotate() { return this.rotation as Readonly<Quat>; }
  get angles(): readonly number[] { return this.euler; }

  get transform() {
    if (this.dirty) this.computeTransform(this.parentNode?.transform);
    return this.world;
  }

  get inverseTransform() {
    if (this.dirty) this.computeTransform(this.parentNode?.transform);
    return this.inverse;
  }

  get invertible(): boolean {
    if (this.dirty) this.computeTransform(this.parentNode?.transform);
    return this.validInverse;
  }

  get worldRevision() {
    if (this.dirty) this.computeTransform(this.parentNode?.transform);
    return this.revision;
  }

  getTransform(): Mat4 {
    return this.transform;
  }

  getRotation(): Mat4 {
    return mat4.fromQuat(this.rotation);
  }

  // Dirty descendants once, so any world-space read can take the clean fast path.
  invalidateWorld() {
    if (this.dirty || this.manual) return;
    this.dirty = true;
    this.branchDirty = true;
    if (this.pendingCount) this.clearPending();
    for (let i = 0; i < this.nodes.length; i++) this.nodes[i].invalidateWorld();
  }

  private clearPending() {
    while (this.pendingCount) this.pendingChildren![--this.pendingCount] = undefined;
  }

  markBranch(child?: RenderNodeInterface) {
    if (this.manual || (this.branchDirty && !this.pendingCount)) return;
    // Keep storage bounded even if a subtree was flushed independently.
    if (child && this.pendingCount + 1 < this.nodes.length) {
      (this.pendingChildren ??= [])[this.pendingCount++] = child;
    } else if (this.pendingCount) this.clearPending();
    if (this.branchDirty) return;
    this.branchDirty = true;
    this.parentNode?.markBranch(this);
  }

  private changed() {
    if (this.dirty || this.manual) return;
    const queued = this.branchDirty;
    this.invalidateWorld();
    if (!queued) this.parentNode?.markBranch(this);
  }

  updateTransforms() {
    if (!this.branchDirty || this.manual) return;
    if (this.dirty) this.computeTransform(this.parentNode?.transform);
    this.branchDirty = false;
    if (this.pendingCount) {
      const pending = this.pendingChildren!;
      for (let i = 0; i < this.pendingCount; i++) {
        pending[i]!.updateTransforms();
        pending[i] = undefined;
      }
      this.pendingCount = 0;
    } else {
      for (let i = 0; i < this.nodes.length; i++) this.nodes[i].updateTransforms();
    }
  }

  // The runtime owns the local position. Only a preview needs a second vector.
  bindPosition(position: number[], source?: { positionDirty: boolean }) {
    this.positionSource = source;
    this.translation = position;
    this.changed();
  }

  positionChanged() {
    if (!this.dirty) this.changed();
  }

  setPosition(x: number, y: number, z: number) {
    // Match the float32 matrix precision for sampled poses and loop endpoints.
    x = Math.fround(x);
    y = Math.fround(y);
    z = Math.fround(z);
    const v = this.translation;
    if (v[0] === x && v[1] === y && v[2] === z) return;
    v[0] = x;
    v[1] = y;
    v[2] = z;
    this.changed();
  }

  setScale(x: number, y: number, z: number) {
    const v = this.scaling;
    if (v[0] === Math.fround(x) && v[1] === Math.fround(y) && v[2] === Math.fround(z)) return;
    vec3.set(x, y, z, v);
    this.changed();
  }

  rotate(x: number, y: number, z: number) {
    this.setQRotate(quat.multiply(this.rotation, quat.fromEuler(x, y, z, rotationOrder)));
  }

  setFromAngles(x: number, y: number, z: number): void {
    const a = this.euler;
    if (a[0] === x && a[1] === y && a[2] === z) return;
    quat.fromEuler(x, y, z, rotationOrder, this.rotation);
    a[0] = x;
    a[1] = y;
    a[2] = z;
    this.changed();
  }

  setQRotate(q: Quat) {
    quat.copy(q, this.rotation);
    const angles = getEulerAngles(q);
    for (let i = 0; i < 3; i++) this.euler[i] = angles[i];
    this.changed();
  }

  addPostTransform(value: Mat4) {
    this.postTransforms.push(mat4.copy(value));
    this.changed();
  }

  // Billboards append rotation and size before finishing the inverse once.
  beginBillboard(parent: Mat4, position: Vec4) {
    mat4.translate(parent, position, this.world);
    this.dirty = false;
  }

  computeTransform(parent = identity) {
    mat4.translate(parent, this.translation, this.world);
    if (this.positionSource) this.positionSource.positionDirty = false;
    mat4.fromQuat(this.rotation, this.inverse);
    mat4.multiply(this.world, this.inverse, this.world);
    mat4.scale(this.world, this.scaling, this.world);
    for (let i = 0; i < this.postTransforms.length; i++) {
      mat4.multiply(this.world, this.postTransforms[i], this.world);
    }
    this.dirty = false;
    this.finishTransform();
  }

  finishTransform() {
    this.revision++;
    const s = this.scaling;
    this.validInverse = s[0] !== 0 && s[1] !== 0 && s[2] !== 0 && (this.parentNode?.invertible ?? true);
    if (this.validInverse) {
      mat4.inverse(this.world, this.inverse);
      for (let i = 0; i < 16; i++) {
        if (!Number.isFinite(this.inverse[i])) {
          this.validInverse = false;
          break;
        }
      }
    }
    // Keep GPU normal data finite. Operations requiring a real inverse check invertible.
    if (!this.validInverse) mat4.identity(this.inverse);
  }

  computeCentroid(): Vec4 {
    throw new Error('not implementd');
  }

  addNode(node: RenderNodeInterface) {
    // Moving within a graph changes transforms, not component membership.
    const moving = node.parentNode && this.sceneGraph && node.sceneGraph === this.sceneGraph;
    if (node.parentNode) {
      if (moving) {
        // A queued child must not survive in the old parent's work list.
        node.parentNode.markBranch();
        const siblings = node.parentNode.nodes;
        const index = siblings.indexOf(node);
        if (index !== -1) siblings.splice(index, 1);
      } else node.detachSelf();
    }
    this.nodes.push(node);
    node.parentNode = this;
    node.refreshMobility();
    node.invalidateWorld();
    this.markBranch();

    if (!moving) this.sceneGraph?.nodeAdded(node);
  }

  removeNode(node: RenderNodeInterface, keepBatches = false) {
    const index = this.nodes.indexOf(node);
    if (index === -1) return;
    this.nodes.splice(index, 1);
    if (this.pendingCount) this.clearPending();

    node.parentNode = null;
    node.refreshMobility();
    node.invalidateWorld();

    node.sceneGraph?.nodeRemoved(node, keepBatches)
  }

  detachSelf() {
    if (this.parentNode) {
      this.parentNode.removeNode(this)
    }
  }

  findNode(node: RenderNode) {
    const index = this.nodes.findIndex((n) => n === node);

    if (index === -1) {
      console.log('node not found!!!!')
    }
  }

  addComponent(component: Component) {
    this.components.add(component);
    component.renderNode = this;

    this.sceneGraph?.componentAdded(component)
  }

  removeComponent(component: Component) {
    if (this.components.delete(component)) {
      this.sceneGraph?.componentRemoved(component);
      component.renderNode = null;
    }
  }

  modelHitTest(origin: Vec4, ray: Vec4, filter?: (node: DrawableInterface) => boolean): HitTestResult | null {
    if (!this.active) return null;
    return this.hitActive(origin, ray, filter);
  }

  private hitActive(origin: Vec4, ray: Vec4, filter?: (node: DrawableInterface) => boolean): HitTestResult | null {
    let best: HitTestResult | null = null;

    for (const component of this.components) {
      if (isDrawableComponent(component) && (!filter || filter(component.drawable))) {
        const hit = component.hitTest(origin, ray);
        if (hit && (!best || hit.t < best.t)) {
          best = { ...hit, node: this };
        }
      }
    }

    for (const child of this.nodes) {
      if (child.enabled && isRenderNode(child)) {
        const hit = child.hitActive(origin, ray, filter);
        if (hit && (!best || hit.t < best.t)) {
          best = hit;
        }
      }
    }

    return best;
  }
}

export const isRenderNode = (r: unknown): r is RenderNode => (
  (r as RenderNode)?.nodes !== undefined
)

export default RenderNode;
