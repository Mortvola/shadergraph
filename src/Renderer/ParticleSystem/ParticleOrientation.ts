import { mat4, vec3, type Mat4, type Vec4 } from 'wgpu-matrix';
import { RenderAlignment, RenderMode } from './Types';
import type { ParticleView } from '../RenderView';

// Scratch storage is used synchronously by a single presentation pass.
export default class ParticleOrientation {
  private readonly transform = mat4.identity();
  private readonly cameraPosition = vec3.create();
  private readonly right = vec3.create();
  private readonly up = vec3.create();
  private readonly forward = vec3.create();
  private readonly stretch = vec3.create(1, 1, 1);
  private viewMode?: RenderMode;

  prepare(mode: RenderMode, alignment: RenderAlignment, emitter: Mat4, camera: ParticleView) {
    const { transform, right, up, forward } = this;
    mat4.identity(transform);
    this.viewMode = undefined;
    if (alignment === RenderAlignment.Local) {
      vec3.normalize(mat4.getAxis(emitter, 0, right), right);
      vec3.normalize(mat4.getAxis(emitter, 1, up), up);
      vec3.normalize(mat4.getAxis(emitter, 2, forward), forward);
      this.setAxes();
    } else if (alignment === RenderAlignment.View && mode !== RenderMode.Mesh) {
      this.viewMode = mode;
      mat4.getTranslation(camera.cameraToWorld, this.cameraPosition);
    }
  }

  private setAxes() {
    mat4.setAxis(this.transform, this.right, 0, this.transform);
    mat4.setAxis(this.transform, this.up, 1, this.transform);
    mat4.setAxis(this.transform, this.forward, 2, this.transform);
  }

  apply(world: Mat4, velocity: Vec4) {
    const { transform, right, up, forward, viewMode } = this;
    if (viewMode !== undefined) {
      mat4.getTranslation(world, forward);
      vec3.subtract(this.cameraPosition, forward, forward);
      vec3.normalize(forward, forward);
      if (viewMode === RenderMode.StretchedBillboard) {
        vec3.normalize(velocity, up);
      } else {
        vec3.set(0, 1, 0, up);
      }
      vec3.cross(up, forward, right);
      vec3.normalize(right, right);
      switch (viewMode) {
        case RenderMode.Billboard:
          vec3.cross(forward, right, up);
          vec3.normalize(up, up);
          break;
        case RenderMode.HorizontalBillboard:
          vec3.copy(up, forward);
          vec3.cross(right, forward, up);
          vec3.normalize(up, up);
          break;
        case RenderMode.VerticalBillboard:
        case RenderMode.StretchedBillboard:
          vec3.cross(right, up, forward);
          vec3.normalize(forward, forward);
          break;
      }
      this.setAxes();
      if (viewMode === RenderMode.StretchedBillboard) {
        this.stretch[1] = vec3.length(velocity);
        mat4.scale(transform, this.stretch, transform);
      }
    }
    mat4.multiply(world, transform, world);
  }
}
