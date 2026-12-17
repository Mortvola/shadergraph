import { mat4d, quat, quatd, vec3 } from 'wgpu-matrix';
import { worldRotation } from './CameraRuntime';
import type { CameraPose } from './RenderView';
import type { RenderNodeInterface } from './Types';

const turn = 2 * Math.PI;
function nearest(angle: number, reference: number) {
  return angle + turn * Math.round((reference - angle) / turn);
}

type Triple = [number, number, number];
const origin = [0, 0, 0];
type LocalPose = Pick<RenderNodeInterface, 'angles' | 'translate'>;

// Editor-only scratch storage. Copy the returned vectors before retaining them for history.
export class CameraPoseConversion {
  private readonly parentRotation = quat.identity();
  private readonly rotation = quatd.identity();
  private readonly previous = quatd.identity();
  private readonly matrix = mat4d.identity();
  private readonly position = vec3.create();
  private readonly result = { translate: [0, 0, 0] as Triple, rotate: [0, 0, 0] as Triple };

  toLocal(pose: CameraPose, parent: RenderNodeInterface | null, reference?: LocalPose) {
    if (parent && !parent.invertible) {
      throw new RangeError('Cannot position the camera because a parent transform is not invertible.');
    }
    const world = pose.cameraToWorld;
    const p = this.position;
    const q = this.rotation;
    vec3.set(world[12], world[13], world[14], p);
    if (!world.every(Number.isFinite)) throw new RangeError('Camera pose must be finite.');
    quatd.fromMat(world, q);
    if (parent) {
      vec3.transformMat4(p, parent.inverseTransform, p);
      const inverse = this.parentRotation;
      worldRotation(parent, inverse);
      quat.conjugate(inverse, inverse);
      quatd.multiply(inverse, q, q);
    }
    this.closestAngles(reference?.angles ?? origin);
    const { translate, rotate } = this.result;
    for (let i = 0; i < 3; i++) {
      if (!Number.isFinite(p[i]) || !Number.isFinite(rotate[i])) {
        throw new RangeError('Camera pose must be finite.');
      }
      const prior = reference?.translate[i];
      translate[i] = prior !== undefined && Math.abs(prior - p[i]) <= 1e-6 * Math.max(1, Math.abs(prior))
        ? prior : p[i];
    }
    return this.result;
  }

  private closestAngles([rx, ry, rz]: readonly number[]) {
    const out = this.result.rotate;
    // Normalize in double precision to retain small cosines near vertical XYZ rotations.
    const q = this.rotation;
    quatd.normalize(q, q);
    // Equivalent rotations can differ in sign or have very different Euler angles near a pole.
    const prior = quatd.fromEuler(rx, ry, rz, 'xyz', this.previous);
    if (Math.abs(quatd.dot(q, prior)) >= 1 - 1e-13) {
      out[0] = rx;
      out[1] = ry;
      out[2] = rz;
      return;
    }
    const m = mat4d.fromQuat(q, this.matrix);
    const cosY = Math.hypot(m[0], m[4]);
    const pitch = Math.atan2(m[8], cosY);
    if (cosY < 1e-6) {
      // Only X + Z or X - Z is observable. Split the smallest correction equally.
      const sign = Math.sign(m[8]);
      const previous = rx + sign * rz;
      const delta = (nearest(Math.atan2(m[6], m[5]), previous) - previous) / 2;
      out[0] = rx + delta;
      out[1] = nearest(pitch, ry);
      out[2] = rz + sign * delta;
      return;
    }
    const a = Math.atan2(-m[9], m[10]);
    const c = Math.atan2(-m[4], m[0]);
    let best = Infinity;
    for (let alternate = 0; alternate < 2; alternate++) {
      const ax = nearest(alternate ? a + Math.PI : a, rx);
      const ay = nearest(alternate ? Math.PI - pitch : pitch, ry);
      const az = nearest(alternate ? c + Math.PI : c, rz);
      const distance = (ax - rx) ** 2 + (ay - ry) ** 2 + (az - rz) ** 2;
      if (!alternate || distance < best) {
        best = distance;
        out[0] = ax;
        out[1] = ay;
        out[2] = az;
      }
    }
  }
}
