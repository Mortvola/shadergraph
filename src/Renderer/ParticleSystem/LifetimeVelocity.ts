import { makeObservable, observable } from 'mobx';
import type { LifetimeVelocityDescriptor } from './Types';
import PSModule from '../Properties/PSModule';
import PSValue from '../Properties/PSValue';
import { removeUndefinedKeys } from '../Properties/Types';

class LifetimeVelocity extends PSModule {
  speedModifier: PSValue;

  constructor(
    descriptor?: LifetimeVelocityDescriptor, onChange?: () => void,
  ) {
    super(descriptor?.enabled, undefined, onChange);

    this.speedModifier = new PSValue(
      descriptor?.speedModifier, undefined, onChange,
    );

    makeObservable(this, {
      speedModifier: observable,
    })
  }

  update(descriptor?: LifetimeVelocityDescriptor, override = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    this.speedModifier.update(descriptor.speedModifier, override);
  }

  toDescriptor(overridesOnly: boolean): LifetimeVelocityDescriptor | undefined {
    const descriptor = {
      enabled: this.enabled.toDescriptor(overridesOnly),
      speedModifier: this.speedModifier.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }
}

export default LifetimeVelocity;
