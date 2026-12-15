import PSModule from '../Properties/PSModule';
import type { LifetimeSizeDescriptor } from './Types';
import { removeUndefinedKeys } from '../Properties/Types';
import PSValue3D from '../Properties/PSValue3D';

class LifetimeSize extends PSModule {
  size: PSValue3D;

  constructor(
    descriptor?: LifetimeSizeDescriptor, onChange?: () => void,
  ) {
    super(descriptor?.enabled, undefined, onChange);

    this.size = new PSValue3D(descriptor?.size, undefined, onChange);
  }

  update(descriptor?: LifetimeSizeDescriptor, override = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    this.size.update(descriptor.size, override);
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
