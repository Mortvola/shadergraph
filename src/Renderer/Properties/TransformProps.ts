import { transformProperties } from '../../Properties/Components';
import type { TransformPropsInterface } from '../Types';
import type { TransformChannel, TransformPropsDescriptor } from '../../Scene/Types/Types';
import { removeUndefinedKeys } from './Types';
import PropsBase from './PropsBase';
import { PSBoolean, PSVec3Type } from './Property';

const fields = transformProperties.fields;

class TransformProps extends PropsBase implements TransformPropsInterface {
  enabled: PSBoolean;

  translate: PSVec3Type

  rotate: PSVec3Type;

  scale: PSVec3Type;

  onChange?: (channel?: TransformChannel) => void;

  constructor(
    descriptor?: Partial<TransformPropsDescriptor>,
    onChange?: () => void,
  ) {
    super()

    this.onChange = onChange

    this.enabled = new PSBoolean(descriptor?.enabled, fields.enabled.defaultValue);
    const channel = (name: TransformChannel) => {
      const field = fields[name];
      const value = descriptor?.[name];
      return new PSVec3Type(value && field.codec.decode(value), field.defaultValue, () => this.handleChange(name));
    };
    this.translate = channel('translate');
    this.rotate = channel('rotate');
    this.scale = channel('scale');
  }

  applyModifications(descriptor: TransformPropsDescriptor, override: boolean) {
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
      enabled: this.enabled.toDescriptor(overridesOnly),
      translate: translateDescriptor ? [...translateDescriptor] : undefined,
      rotate: rotateDescriptor ? [...rotateDescriptor] : undefined,
      scale: scaleDescriptor ? [...scaleDescriptor] : undefined,
    }

    return removeUndefinedKeys(descriptor)
  }

  handleChange(channel?: TransformChannel) {
    if (this.onChange) {
      this.onChange(channel)
    }
  }
}

export default TransformProps;
