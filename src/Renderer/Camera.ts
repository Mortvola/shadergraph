import type { Vec4 } from 'wgpu-matrix';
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

  computeRotationInfo() {
    const p1 = vec4.transformMat4(vec4.create(0, 0, 0, 1), this.cameraToWorld)

    const transform = mat4.identity()
    mat4.translate(transform, this.finalTranslate, transform)
    mat4.rotateY(transform, degToRad(this.finalRotateY), transform)
    mat4.translate(transform, vec3.negate(this.finalTranslate), transform)
    mat4.translate(transform, this.position, transform)

    const p2 = vec4.transformMat4(vec4.create(0, 0, 0, 1), transform)

    const v1 = vec3.subtract(p1, p2)
    v1[1] = 0
    vec3.normalize(v1, v1)

    const angle = normalizeDegrees(radToDeg(Math.atan2(v1[0], v1[2])))

    this.position = p2;
    runInAction(() => {
      this.finalRotateY = 0;
    })
    this.rotateY = angle
    this.finalTranslate = this.rotationPoint.slice()
  }

  setRotatePoint(point: Vec4) {
    this.rotationPoint = point.slice()
    this.updateRotation = true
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
    mat4.rotateY(pose, degToRad(this.finalRotateY), pose);
    mat4.translate(pose, vec3.negate(pivot, this.translation), pose);
    mat4.translate(pose, p, pose);
    mat4.rotateY(pose, degToRad(this.rotateY), pose);
    mat4.rotateX(pose, degToRad(this.rotateX), pose);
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
