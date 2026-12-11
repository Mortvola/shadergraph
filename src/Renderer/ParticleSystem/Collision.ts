import PSModule from '../Properties/PSModule';
import type { CollisionDescriptor } from './Types';
import { removeUndefinedKeys } from '../Properties/Types';
import { PSNumber } from '../Properties/Property';

export const COLLISION_DEFAULTS = { enabled: false, bounce: 1, dampen: 0 } as const;

class Collision extends PSModule {
  bounce: PSNumber

  dampen: PSNumber;

  constructor(descriptor?: CollisionDescriptor, onChange?: () => void) {
    super(descriptor?.enabled, COLLISION_DEFAULTS.enabled, onChange);

    this.bounce = new PSNumber(descriptor?.bounce, COLLISION_DEFAULTS.bounce, onChange);
    this.dampen = new PSNumber(descriptor?.dampen, COLLISION_DEFAULTS.dampen, onChange);
  }

  update(descriptor?: CollisionDescriptor, override = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    this.bounce.applyModifications(descriptor.bounce, override);
    this.dampen.applyModifications(descriptor.dampen, override);
  }

  toDescriptor(overridesOnly: boolean): CollisionDescriptor | undefined {
    const descriptor = {
      enabled: this.enabled.toDescriptor(overridesOnly),
      bounce: this.bounce.toDescriptor(overridesOnly),
      dampen: this.dampen.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }

  protected setOnChange(onChange: () => void) {
    super.setOnChange(onChange)

    this.bounce.onChange = onChange;
    this.dampen.onChange = onChange;
  }
}

export default Collision;
