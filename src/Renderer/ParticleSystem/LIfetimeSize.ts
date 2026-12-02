import PSModule from '../Properties/PSModule';
import {
  isPSValue3DDescriptor,
  type PSValue3DDescriptor,
  type PSValueDescriptor,
  PSValueType,
  type LifetimeSizeDescriptor,
} from './Types';
import { removeUndefinedKeys } from '../Properties/Types';
import PSValue3D from '../Properties/PSValue3D';

class LifetimeSize extends PSModule {
  size: PSValue3D;

  constructor(
    descriptor?: LifetimeSizeDescriptor, onChange?: () => void,
  ) {
    super(descriptor?.enabled, undefined, onChange);

    if ( descriptor?.size === undefined || isPSValue3DDescriptor(descriptor?.size)) {
      this.size = new PSValue3D(descriptor?.size, undefined, onChange);
    }
    else {
      const valueDescriptor: PSValueDescriptor = descriptor?.size ?? { type: PSValueType.Constant, value: [1, 1] }
      const tmpDescriptor: PSValue3DDescriptor = {
        separateAxes: false,
        type: descriptor?.size?.type ?? PSValueType.Constant,
        values: [valueDescriptor, valueDescriptor, valueDescriptor],
      }

      this.size = new PSValue3D(tmpDescriptor, undefined, onChange);
    }
  }

  update(descriptor?: LifetimeSizeDescriptor, override = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    if (descriptor.size && isPSValue3DDescriptor(descriptor.size)) {
      this.size.update(descriptor.size, override);
    } else if (descriptor.size) {
      const value = descriptor.size;
      this.size.update({
        separateAxes: false, type: value.type ?? PSValueType.Constant, values: [value, value, value],
      }, override);
    }
  }

  toDescriptor(overridesOnly: boolean): LifetimeSizeDescriptor | undefined {
    const descriptor = {
      enabled: this.enabled.toDescriptor(overridesOnly),
      size: this.size.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }
}

export default LifetimeSize;
