import { removeUndefinedKeys } from '../../Properties/Types';
import type { Vec4} from 'wgpu-matrix';
import { vec4 } from 'wgpu-matrix';
import { SHAPE_DEFAULTS, type SphereDescriptor } from '../Types';
import { PSNumber } from '../../Properties/Property';

class Sphere {
  radius: PSNumber;

  hemisphere = false;

  constructor(
    hemisphere = false,
    descriptor?: SphereDescriptor,
    onChange?: () => void,
  ) {
    this.radius = new PSNumber(descriptor?.radius, SHAPE_DEFAULTS.sphereRadius, onChange)
    this.hemisphere = hemisphere;
  }

  toDescriptor(overridesOnly: boolean): SphereDescriptor | undefined {
    const descriptor = {
      radius: this.radius.toDescriptor(overridesOnly),
      hemisphere: (!overridesOnly || this.radius.override) ? this.hemisphere : undefined,
    }

    return removeUndefinedKeys(descriptor)
  }

  getPositionAndDirection(random = Math.random): [Vec4, Vec4] {
    const p = this.getPoint(random);
    const direction = vec4.normalize(vec4.subtract(p, vec4.create(0, 0, 0, 1)));

    return [p, direction];
  }

  // Find random point on a sphere with uniform distribution
  // Source: http://mathworld.wolfram.com/SpherePointPicking.html
  private getPoint(random: () => number) {
    const u = random();
    const v = random();
    const theta = u * 2.0 * Math.PI;
    const phi = Math.acos(2.0 * v - 1.0);

    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    const x = sinPhi * cosTheta;
    let y = sinPhi * sinTheta;
    const z = cosPhi;

    if (this.hemisphere) {
      y = Math.abs(y);
    }

    //const r = Math.cbrt(random());
    const r  = this.radius.get();

    return vec4.create(x * r, y * r, z * r, 1);
  }
}

export default Sphere;
