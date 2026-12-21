import { transformProperties } from '../../Properties/Components';
import type { TransformPropsInterface } from '../Types';
import type { TransformChannel, TransformPropsDescriptor } from '../../Scene/Types/Types';
import { removeUndefinedKeys } from './Types';
import PropsBase from './PropsBase';
import { AuthoredProperty, PSVec3Type } from './Property';

const fields = transformProperties.fields;

class TransformProps extends PropsBase implements TransformPropsInterface {
  readonly static: AuthoredProperty<boolean>;
  readonly enabled: AuthoredProperty<boolean>;
  readonly translate: PSVec3Type;
  readonly rotate: PSVec3Type;
  readonly scale: PSVec3Type;

  constructor(descriptor?: Partial<TransformPropsDescriptor>) {
    super();
    const fixed = descriptor?.static;
    this.static = new AuthoredProperty(fixed === undefined ? undefined : fields.static.codec.decode(fixed),
      fields.static.defaultValue);
    this.enabled = new AuthoredProperty(descriptor?.enabled, fields.enabled.defaultValue);
    const channel = (name: TransformChannel) => {
      const field = fields[name];
      const value = descriptor?.[name];
      return new PSVec3Type(value && field.codec.decode(value), field.defaultValue);
    };
    this.translate = channel('translate');
    this.rotate = channel('rotate');
    this.scale = channel('scale');
  }

  applyModifications(descriptor: TransformPropsDescriptor, override: boolean) {
    if (descriptor.static !== undefined) {
      this.static.applyModifications(fields.static.codec.decode(descriptor.static), override);
    }
    this.enabled.applyModifications(descriptor.enabled, override);

    if (descriptor.translate) {
      this.translate.applyModifications(descriptor.translate, override)
    }

    if (descriptor.rotate) {
      this.rotate.applyModifications(descriptor.rotate, override)
    }

    if (descriptor.scale) {
      this.scale.applyModifications(descriptor.scale, override)
    }
  }

  toDescriptor(overridesOnly: boolean): TransformPropsDescriptor | undefined {
    const translateDescriptor = this.translate.toDescriptor(overridesOnly);
    const rotateDescriptor = this.rotate.toDescriptor(overridesOnly);
    const scaleDescriptor = this.scale.toDescriptor(overridesOnly);

    const descriptor = {
      static: this.static.toDescriptor(overridesOnly),
      enabled: this.enabled.toDescriptor(overridesOnly),
      translate: translateDescriptor ? [...translateDescriptor] : undefined,
      rotate: rotateDescriptor ? [...rotateDescriptor] : undefined,
      scale: scaleDescriptor ? [...scaleDescriptor] : undefined,
    }

    return removeUndefinedKeys(descriptor)
  }
}

export default TransformProps;
