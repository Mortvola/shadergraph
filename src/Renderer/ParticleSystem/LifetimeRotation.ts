import PSModule from '../Properties/PSModule';
import {
  type LifetimeRotationDescriptor,
} from './Types';
import { removeUndefinedKeys } from '../Properties/Types';
import PSValue3D from '../Properties/PSValue3D';

class LifetimeRotation extends PSModule {
  angularVelocity: PSValue3D;

  constructor(descriptor?: LifetimeRotationDescriptor) {
    super(descriptor?.enabled);

    this.angularVelocity = new PSValue3D(descriptor?.angularVelocity);
  }

  update(descriptor?: LifetimeRotationDescriptor, override = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    this.angularVelocity.update(descriptor.angularVelocity, override);
  }

  toDescriptor(overridesOnly: boolean): LifetimeRotationDescriptor | undefined {
    const descriptor = {
      enabled: this.enabled.toDescriptor(overridesOnly),
      angularVelocity: this.angularVelocity.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }
}

export default LifetimeRotation;
