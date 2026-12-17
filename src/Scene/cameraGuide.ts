import { vec4d } from 'wgpu-matrix';
import { RenderView, type SubmittedView } from '../Renderer/RenderView';
import type CameraRuntime from '../Renderer/CameraRuntime';
import { projectSegment } from './guideProjection';

// Four corners per plane, the optical origin and three vertices for the up indicator.
const points = () => Array.from({ length: 12 }, () => vec4d.create(0, 0, 0, 1));

export type CameraPaths = { near: string; far: string; sides: string; rays: string; up: string };

export class CameraGuide {
  private readonly view = new RenderView();
  private readonly local = points();
  private readonly world = points();
  private readonly clip = points();
  private frame?: SubmittedView;
  private frameRevision = -1;
  private paths?: CameraPaths;

  project(camera: Pick<CameraRuntime, 'evaluateView'>, frame: SubmittedView): CameraPaths {
    const view = this.view;
    const lensRevision = view.lens.revision;
    const poseRevision = view.poseRevision;
    camera.evaluateView(view);
    view.update(frame.width, frame.height, frame.outputAspect);

    const lensChanged = view.lens.revision !== lensRevision;
    if (lensChanged) this.updateLens();
    if (lensChanged || view.poseRevision !== poseRevision) {
      for (let i = 0; i < this.local.length; i++) {
        vec4d.transformMat4(this.local[i], view.cameraToWorld, this.world[i]);
      }
    } else if (this.paths && this.frame === frame && this.frameRevision === frame.revision) {
      return this.paths;
    }

    this.frame = frame;
    this.frameRevision = frame.revision;
    for (let i = 0; i < this.world.length; i++) {
      vec4d.transformMat4(this.world[i], frame.viewProjection, this.clip[i]);
    }
    const edge = (a: number, b: number) => projectSegment(this.clip[a], this.clip[b]);
    let near = '', far = '', sides = '', rays = '';
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      near += edge(i, next);
      far += edge(i + 4, next + 4);
      sides += edge(i, i + 4);
      if (view.lens.mode === 'Perspective') rays += edge(8, i);
    }
    const up = edge(9, 10) + edge(10, 11) + edge(11, 9);
    this.paths = { near, far, sides, rays, up };
    return this.paths;
  }

  private updateLens() {
    const { matrix, mode, near, far } = this.view.lens;
    // At camera-space z = -distance, clip w is distance (perspective) or 1.
    // Inverting the float32 depth terms can turn a distant finite plane into infinity.
    for (const offset of [0, 4]) {
      const distance = offset === 0 ? near : far;
      const w = mode === 'Perspective' ? distance : 1;
      const x = w / matrix[0];
      const y = w / matrix[5];
      vec4d.set(-x, y, -distance, 1, this.local[offset]);
      vec4d.set(x, y, -distance, 1, this.local[offset + 1]);
      vec4d.set(x, -y, -distance, 1, this.local[offset + 2]);
      vec4d.set(-x, -y, -distance, 1, this.local[offset + 3]);
    }

    // Keep the triangle on the upper face, clear of the tiny default perspective near plane.
    const depth = mode === 'Perspective' ? Math.min(far, Math.max(near, 1)) : near;
    const w = mode === 'Perspective' ? depth : 1;
    const y = w / matrix[5];
    const size = 0.2 * Math.min(y, w / matrix[0]);
    vec4d.set(-size, y, -depth, 1, this.local[9]);
    vec4d.set(0, y + size, -depth, 1, this.local[10]);
    vec4d.set(size, y, -depth, 1, this.local[11]);
  }
}
