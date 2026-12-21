import { mat4, vec4, type Mat4 } from 'wgpu-matrix';
import type { CameraSettings } from './CameraRuntime';
import { degToRad } from './Math';

export interface CameraPose {
  readonly cameraToWorld: Mat4;
  readonly poseRevision: number;
}

export type ParticleView = Pick<CameraPose, 'cameraToWorld'>;

export type LensSnapshot = { nearClip: number, farClip: number } & (
  { projection: 'Perspective', fieldOfView: number }
  | { projection: 'Orthographic', orthographicSize: number }
);

const pixelsPerHalfExtent = 80;
const gridDepth = 200;

export class CameraProjection {
  mode: 'Perspective' | 'Orthographic' = 'Perspective';
  verticalFov = 45;
  // An undefined size selects the editor pixel grid.
  orthographicSize?: number;
  near = 0.125;
  far = 2000;

  readonly matrix = mat4.identity();
  revision = 0;
  private previousMode?: CameraProjection['mode'];
  private previousFov = 0;
  private previousNear = 0;
  private previousFar = 0;
  private previousAspect = 0;
  private previousSize?: number;
  private previousWidth = 0;
  private previousHeight = 0;

  matchLens(snapshot: LensSnapshot) {
    this.mode = snapshot.projection;
    this.near = snapshot.nearClip;
    this.far = snapshot.farClip;
    if (snapshot.projection === 'Perspective') this.verticalFov = snapshot.fieldOfView;
    else this.orthographicSize = snapshot.orthographicSize;
  }

  update(aspect: number, width: number, height: number) {
    const sameMode = this.previousMode === this.mode;
    if (this.mode === 'Perspective') {
      if (sameMode && this.previousFov === this.verticalFov && this.previousAspect === aspect
        && this.previousNear === this.near && this.previousFar === this.far) return;
      mat4.perspective(degToRad(this.verticalFov), aspect, this.near, this.far, this.matrix);
      this.previousFov = this.verticalFov;
      this.previousNear = this.near;
      this.previousFar = this.far;
      this.previousAspect = aspect;
    } else if (this.orthographicSize !== undefined) {
      if (sameMode && this.previousSize === this.orthographicSize && this.previousAspect === aspect
        && this.previousNear === this.near && this.previousFar === this.far) return;
      const y = this.orthographicSize;
      const x = y * aspect;
      mat4.ortho(-x, x, -y, y, this.near, this.far, this.matrix);
      this.previousSize = y;
      this.previousAspect = aspect;
      this.previousNear = this.near;
      this.previousFar = this.far;
    } else {
      // Editor orthographic zoom is defined in viewport pixels, independent of render scale.
      if (sameMode && this.previousSize === undefined
        && this.previousWidth === width && this.previousHeight === height) return;
      const x = width / pixelsPerHalfExtent;
      const y = height / pixelsPerHalfExtent;
      mat4.ortho(-x, x, -y, y, -gridDepth, gridDepth, this.matrix);
      this.previousSize = undefined;
      this.previousWidth = width;
      this.previousHeight = height;
    }
    this.previousMode = this.mode;
    this.revision++;
  }
}

// One per render target. Copy the pose before particle presentation so navigation
// during asynchronous work cannot change the matrices used by the same frame.
export class RenderView {
  readonly cameraToWorld = mat4.identity();
  readonly worldToCamera = mat4.identity();
  readonly position = vec4.create(0, 0, 0, 1);
  readonly lens = new CameraProjection();
  readonly aspect = new Float32Array(1);
  readonly viewProjection = mat4.identity();
  // Zero selects Legacy. Every valid Linear HDR gain is strictly positive.
  private gain = 0;
  automaticExposure = false;
  exposureRevision = 0;
  whiteBalanceK = 6500;
  tint = 0;
  toneMapping: CameraSettings['toneMapping'] = 'None';
  get exposureGain() { return this.gain; }
  get linearHDR() { return this.gain > 0; }
  poseRevision = 0;
  cameraFrameRevision = 0;
  viewportRevision = 0;
  revision = 0;
  width = 0;
  height = 0;
  private viewportWidth = 0;
  private viewportHeight = 0;
  private source?: CameraPose;
  private sourceRevision = -1;
  private combinedPose = -1;
  private combinedProjection = -1;

  captureLens(): LensSnapshot {
    const { mode, verticalFov, orthographicSize, near, far } = this.lens;
    if (mode === 'Perspective') {
      return { projection: mode, fieldOfView: verticalFov, nearClip: near, farClip: far };
    }
    if (orthographicSize !== undefined) {
      return { projection: mode, orthographicSize, nearClip: near, farClip: far };
    }
    const height = this.viewportHeight || this.height;
    if (!height) throw new RangeError('A viewport height is required for the editor pixel grid.');
    return {
      projection: mode, orthographicSize: height / pixelsPerHalfExtent, nearClip: -gridDepth, farClip: gridDepth,
    };
  }

  setPose(source: CameraPose, exposureGain = 0, toneMapping: CameraSettings['toneMapping'] = 'None',
    whiteBalanceK = 6500, tint = 0, automatic = false) {
    const enabled = automatic && exposureGain > 0;
    if (this.source !== source || this.automaticExposure !== enabled) this.exposureRevision++;
    this.automaticExposure = enabled;
    this.whiteBalanceK = whiteBalanceK;
    this.tint = tint;
    this.toneMapping = exposureGain ? toneMapping : 'None';
    if (this.gain !== exposureGain) {
      this.gain = exposureGain;
      this.cameraFrameRevision++;
    }
    if (source === this.source && source.poseRevision === this.sourceRevision) return;
    this.source = source;
    this.sourceRevision = source.poseRevision;
    const pose = source.cameraToWorld;
    mat4.copy(pose, this.cameraToWorld);
    mat4.inverse(pose, this.worldToCamera);
    this.poseRevision++;
    if (pose[12] !== this.position[0] || pose[13] !== this.position[1] || pose[14] !== this.position[2]) {
      vec4.set(pose[12], pose[13], pose[14], 1, this.position);
      this.cameraFrameRevision++;
    }
  }

  releasePose() {
    this.automaticExposure = false;
    if (this.gain) this.cameraFrameRevision++;
    this.whiteBalanceK = 6500;
    this.tint = 0;
    this.toneMapping = 'None';
    this.gain = 0;
    this.source = undefined;
  }

  hasPose(source: CameraPose) {
    return this.source === source;
  }

  clearViewportPixelSize() {
    this.viewportWidth = 0;
    this.viewportHeight = 0;
  }

  setViewportPixelSize(width: number, height: number) {
    this.viewportWidth = Math.max(1, Math.round(width));
    this.viewportHeight = Math.max(1, Math.round(height));
  }

  update(width: number, height: number, aspect = width / height) {
    if (this.width !== width || this.height !== height || this.aspect[0] !== Math.fround(aspect)) {
      this.width = width;
      this.height = height;
      this.aspect[0] = aspect;
      this.viewportRevision++;
    }
    this.lens.update(this.aspect[0], this.viewportWidth || width, this.viewportHeight || height);
    if (this.combinedPose === this.poseRevision && this.combinedProjection === this.lens.revision) return;
    mat4.multiply(this.lens.matrix, this.worldToCamera, this.viewProjection);
    this.combinedPose = this.poseRevision;
    this.combinedProjection = this.lens.revision;
    this.revision++;
  }
}

// Picking and guides must keep seeing the submitted frame until the next submission succeeds.
export class SubmittedView {
  readonly viewProjection = mat4.identity();
  private readonly inverse = mat4.identity();
  private inverseDirty = true;
  private source?: RenderView;
  private sourceRevision = -1;
  revision = 0;
  width = 0;
  height = 0;

  valid = false;
  outputAspect = 1;

  capture(view: RenderView, outputAspect = view.aspect[0]) {
    this.valid = true;
    this.outputAspect = outputAspect;
    this.width = view.width;
    this.height = view.height;
    if (this.source === view && this.sourceRevision === view.revision) return;
    mat4.copy(view.viewProjection, this.viewProjection);
    this.source = view;
    this.sourceRevision = view.revision;
    this.revision++;
    this.inverseDirty = true;
  }

  get inverseViewProjection() {
    if (this.inverseDirty) {
      mat4.inverse(this.viewProjection, this.inverse);
      this.inverseDirty = false;
    }
    return this.inverse;
  }
}

// Each slot remembers its own successful write. Replacing a binding or retrying
// a partial upload must not leave a camera uniform uninitialized.
export class CameraUniforms {
  private readonly cameraFrame = new Float32Array(4);
  private readonly destinations: GPUBuffer[] = [];
  private readonly sources: RenderView[] = [];
  private readonly revisions: number[] = [];

  upload(queue: GPUQueue, buffers: readonly GPUBuffer[], view: RenderView) {
    this.write(queue, buffers, view, 0, view.lens.revision, view.lens.matrix);
    this.write(queue, buffers, view, 1, view.poseRevision, view.worldToCamera);
    this.write(queue, buffers, view, 2, view.poseRevision, view.cameraToWorld);
    this.write(queue, buffers, view, 3, view.cameraFrameRevision, view.position);
    this.write(queue, buffers, view, 4, view.aspect[0], view.aspect);
  }

  private write(queue: GPUQueue, buffers: readonly GPUBuffer[], view: RenderView, slot: number,
    revision: number, data: Float32Array) {
    if (this.destinations[slot] === buffers[slot] && this.sources[slot] === view
      && this.revisions[slot] === revision) return;
    if (slot === 3) {
      this.cameraFrame.set(data);
      this.cameraFrame[3] = view.exposureGain;
      data = this.cameraFrame;
    }
    queue.writeBuffer(buffers[slot], 0, data);
    this.destinations[slot] = buffers[slot];
    this.sources[slot] = view;
    this.revisions[slot] = revision;
  }
}
