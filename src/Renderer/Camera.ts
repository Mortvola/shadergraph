import type { Mat4, Vec4 } from 'wgpu-matrix';
import { vec4, mat4, quat, vec3 } from 'wgpu-matrix';
import { normalizeDegrees, degToRad, radToDeg } from './Math';
import { observable, runInAction } from 'mobx';
import type { CameraPose } from './RenderView';

export default class EditorCamera implements CameraPose {
  readonly cameraToWorld = mat4.identity();
  poseRevision = 0;
  private readonly previous = {
    position: vec3.create(), pivot: vec3.create(),
    finalRotateY: 0, rotateY: 0, rotateX: 0, offset: NaN,
  };
  private readonly translation = vec3.create();
  private readonly movement = vec4.create();
  private readonly yaw = quat.identity();
  private readonly movementRotation = mat4.identity();
  private previousYaw = 0;
  private matchedBasis?: Mat4;
  private initialPitch = 0;
  private initialYaw = 0;

  @observable
  accessor offset = 5;

  position = vec4.create(0, 0, 0, 1);

  @observable
  accessor rotateX = -35;

  rotateY = 0;

  @observable
  accessor finalRotateY = 0;

  moveDirection = vec4.create(0, 0, 0, 0);

  currentVelocity = vec4.create(0, 0, 0, 0);

  maxVelocity = 10;

  rotationPoint = vec4.create(0, 0, 0, 1);

  finalTranslate = vec3.create(0, 0, 0)

  moveCameraTo: Vec4 | null = null;

  moveCameraStartTime: number | null = null;

  updateRotation = false

  constructor(offset?: number, position?: Vec4) {
    this.offset = offset ?? this.offset;
    this.position = position ?? this.position;
  }

  stopMovement() {
    this.moveDirection = vec4.create();
    this.currentVelocity.fill(0);
    this.moveCameraTo = null;
    this.moveCameraStartTime = null;
  }

  updatePosition(elapsedTime: number, timestamp: number) {
    if (this.moveCameraTo !== null && this.moveCameraStartTime === null) {
      this.moveCameraStartTime = timestamp;
    }

    const velocity = this.currentVelocity;
    if (this.moveDirection[0] || this.moveDirection[2] || velocity[0] || velocity[2]) {
      if (this.previousYaw !== this.rotateY) {
        quat.fromEuler(0, degToRad(this.rotateY), 0, 'yxz', this.yaw);
        mat4.fromQuat(this.yaw, this.movementRotation);
        this.previousYaw = this.rotateY;
      }
      const delta = this.movement;
      vec4.mulScalar(this.moveDirection, this.maxVelocity, delta);
      vec4.subtract(delta, velocity, delta);
      vec4.mulScalar(delta, elapsedTime * 10, delta);
      vec4.add(velocity, delta, velocity);
      vec4.mulScalar(velocity, elapsedTime, delta);
      vec4.transformMat4(delta, this.movementRotation, delta);
      this.position[0] += delta[0];
      this.position[2] += delta[2];
    }

    if (this.moveCameraTo) {
      const direction = vec4.subtract(this.moveCameraTo, this.position, this.movement);
      vec4.normalize(direction, direction);

      const change = vec4.mulScalar(direction, elapsedTime * 30, direction);

      this.position[0] += change[0];
      this.position[2] += change[2];

      if (this.moveCameraStartTime === null || timestamp - this.moveCameraStartTime > 2000) {
        this.moveCameraTo = null;
      }
    }

    this.updatePose();
  }

  // Keep preference-backed angles intact. Subsequent orbit input is relative to this pose.
  matchPose(source: CameraPose) {
    const pose = source.cameraToWorld;
    if (!pose.every(Number.isFinite)) throw new RangeError('Camera pose must be finite.');
    this.stopMovement();
    this.updateRotation = false;
    this.initialPitch = this.rotateX;
    this.initialYaw = this.finalRotateY;
    // Use the right axis for a stable horizontal heading when looking straight up or down.
    const heading = Math.hypot(pose[8], pose[10]) < 1e-6
      ? Math.atan2(-pose[2], pose[0]) : Math.atan2(pose[8], pose[10]);
    this.rotateY = radToDeg(heading);
    const basis = this.matchedBasis ??= mat4.identity();
    mat4.rotationY(-heading, basis);
    mat4.multiply(basis, pose, basis);
    basis[12] = basis[13] = basis[14] = 0;
    for (let i = 0; i < 3; i++) {
      this.position[i] = pose[12 + i] - pose[8 + i] * this.offset;
    }
    vec3.copy(this.position, this.finalTranslate);
    this.previous.offset = NaN;
    this.updatePose();
  }

  computeRotationInfo() {
    // Fold the completed orbit into the anchor and heading before changing pivot.
    const angle = this.finalRotateY - this.initialYaw;
    const pivot = this.finalTranslate;
    vec3.rotateY(this.position, pivot, degToRad(angle), this.position);
    this.rotateY = normalizeDegrees(this.rotateY + angle);
    this.initialYaw = this.finalRotateY;
    vec3.copy(this.rotationPoint, pivot);
  }

  setRotatePoint(point: Vec4) {
    this.rotationPoint = point.slice()
    this.updateRotation = true
  }

  focusPoint(point: Vec4, orthographic: boolean) {
    this.updatePose();
    const pose = this.cameraToWorld;
    // Use axial depth rather than the length of the off-center picking ray.
    const depth = (pose[12] - point[0]) * pose[8] + (pose[13] - point[1]) * pose[9]
      + (pose[14] - point[2]) * pose[10];
    if (!Number.isFinite(depth) || (!orthographic && depth <= 0)) return false;

    this.stopMovement();
    this.updateRotation = false;
    vec3.copy(point, this.position);
    vec3.copy(point, this.finalTranslate);
    vec3.copy(point, this.rotationPoint);
    // The orthographic editor grid can also show geometry behind the camera.
    if (depth > 0) runInAction(() => { this.offset = depth; });
    this.updatePose();
    return true;
  }

  pan(right: number, up: number) {
    // Move both sides of the orbit by the same world delta, including a pending pivot.
    const heading = degToRad(this.finalRotateY - this.initialYaw + this.rotateY);
    const x = Math.cos(heading) * right;
    const z = -Math.sin(heading) * right;
    for (const point of [this.position, this.finalTranslate, this.rotationPoint]) {
      point[0] += x;
      point[1] += up;
      point[2] += z;
    }
    this.updatePose();
  }

  changeRotation(deltaX: number, deltaY: number) {
    if (this.updateRotation) {
      this.computeRotationInfo()
      this.updateRotation = false
    }

    runInAction(() => {
      this.finalRotateY = normalizeDegrees(this.finalRotateY + deltaX);
      this.rotateX = normalizeDegrees(this.rotateX + deltaY);
    })

    this.updatePose();
  }

  updatePose() {
    // Navigation and preference restoration can mutate the vectors in place.
    const last = this.previous;
    const p = this.position;
    const pivot = this.finalTranslate;
    if (vec3.equals(last.position, p) && vec3.equals(last.pivot, pivot)
      && last.finalRotateY === this.finalRotateY && last.rotateY === this.rotateY
      && last.rotateX === this.rotateX && last.offset === this.offset) return;
    vec3.copy(p, last.position);
    vec3.copy(pivot, last.pivot);
    last.finalRotateY = this.finalRotateY;
    last.rotateY = this.rotateY;
    last.rotateX = this.rotateX;
    last.offset = this.offset;

    const pose = this.cameraToWorld;
    mat4.translation(pivot, pose);
    mat4.rotateY(pose, degToRad(this.finalRotateY - this.initialYaw), pose);
    mat4.translate(pose, vec3.negate(pivot, this.translation), pose);
    mat4.translate(pose, p, pose);
    mat4.rotateY(pose, degToRad(this.rotateY), pose);
    if (this.matchedBasis) mat4.multiply(pose, this.matchedBasis, pose);
    mat4.rotateX(pose, degToRad(this.rotateX - this.initialPitch), pose);
    mat4.translate(pose, vec3.set(0, 0, this.offset, this.translation), pose);
    this.poseRevision++;
  }

  changeOffset(delta: number) {
    runInAction(() => {
      this.offset *= (1 + (delta / 16));
    })

    this.updatePose();
  }
}
