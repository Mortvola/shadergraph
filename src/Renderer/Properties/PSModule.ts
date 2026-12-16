import { PSBoolean } from './Property'
import { isProperty } from './Types';

class PSModule {
  enabled: PSBoolean;

  constructor(
    enabled: boolean | PSBoolean | undefined,
    defaultEnabled = false,
  ) {
    this.enabled = enabled instanceof PSBoolean ? enabled : new PSBoolean(enabled, defaultEnabled)
  }

  get hasOverrides(): boolean {
    for (const property in this) {
      if (isProperty(this[property]) && this[property].override) {
        return true;
      }
    }

    return false;
  }
}

export default PSModule;
