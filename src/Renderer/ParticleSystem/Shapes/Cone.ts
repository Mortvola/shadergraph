import { SHAPE_DEFAULTS, type ConeDescriptor } from '../Types';
import { removeUndefinedKeys } from '../../Properties/Types';
import { PSNumber } from '../../Properties/Property';

class Cone {
  angle: PSNumber;

  originRadius: PSNumber;

  constructor(descriptor?: ConeDescriptor, onChange?: () => void) {
    this.angle = new PSNumber(descriptor?.angle, SHAPE_DEFAULTS.cone.angle, onChange);
    this.originRadius = new PSNumber(
      descriptor?.originRadius, SHAPE_DEFAULTS.cone.originRadius, onChange,
    );
  }

  toDescriptor(overridesOnly: boolean): ConeDescriptor | undefined {
    const descriptor = {
      angle: this.angle.toDescriptor(overridesOnly),
      originRadius: this.originRadius.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }
}

export default Cone;
