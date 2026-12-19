import { probeProperties } from '../../Properties/Components';
import type { OverrideDescriptorOf, ValuesOf } from '../../Properties/Schema';
import { AuthoredProperty } from './Property';
import PropsBase from './PropsBase';
import { removeUndefinedKeys } from './Types';

export type ProbeDescriptor = OverrideDescriptorOf<typeof probeProperties>;
export type ProbeSettings = ValuesOf<typeof probeProperties>;

export default class ReflectionProbeProps extends PropsBase {
  readonly enabled: AuthoredProperty<boolean>;
  readonly sizeX: AuthoredProperty<number>;
  readonly sizeY: AuthoredProperty<number>;
  readonly sizeZ: AuthoredProperty<number>;
  readonly fadeDistance: AuthoredProperty<number>;
  readonly intensity: AuthoredProperty<number>;

  constructor(descriptor?: ProbeDescriptor) {
    super();
    const data = probeProperties.decode(descriptor);
    const fields = probeProperties.fields;
    this.enabled = new AuthoredProperty(data.enabled, fields.enabled.defaultValue);
    this.sizeX = new AuthoredProperty(data.sizeX, fields.sizeX.defaultValue);
    this.sizeY = new AuthoredProperty(data.sizeY, fields.sizeY.defaultValue);
    this.sizeZ = new AuthoredProperty(data.sizeZ, fields.sizeZ.defaultValue);
    this.fadeDistance = new AuthoredProperty(data.fadeDistance, fields.fadeDistance.defaultValue);
    this.intensity = new AuthoredProperty(data.intensity, fields.intensity.defaultValue);
  }

  applyModifications(descriptor: ProbeDescriptor, override: boolean, reset = false) {
    const data = reset ? probeProperties.decode(descriptor) : probeProperties.decodeOverrides(descriptor);
    this.enabled.applyModifications(data.enabled, override);
    this.sizeX.applyModifications(data.sizeX, override);
    this.sizeY.applyModifications(data.sizeY, override);
    this.sizeZ.applyModifications(data.sizeZ, override);
    this.fadeDistance.applyModifications(data.fadeDistance, override);
    this.intensity.applyModifications(data.intensity, override);
  }

  toDescriptor(overridesOnly: boolean) {
    return removeUndefinedKeys({
      enabled: this.enabled.toDescriptor(overridesOnly),
      sizeX: this.sizeX.toDescriptor(overridesOnly), sizeY: this.sizeY.toDescriptor(overridesOnly),
      sizeZ: this.sizeZ.toDescriptor(overridesOnly), fadeDistance: this.fadeDistance.toDescriptor(overridesOnly),
      intensity: this.intensity.toDescriptor(overridesOnly),
    });
  }
}
