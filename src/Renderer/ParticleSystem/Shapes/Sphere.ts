import { removeUndefinedKeys } from '../../Properties/Types';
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
}

export default Sphere;
