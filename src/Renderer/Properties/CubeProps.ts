import PropsBase from './PropsBase';
import { removeUndefinedKeys } from './Types';
import { PSBoolean, PSMaterialItem } from './Property';

export type CubePropsDescriptor = {
  castShadows?: boolean;
  materialId?: number;
};

export default class CubeProps extends PropsBase {
  readonly materialId: PSMaterialItem;
  readonly castShadows: PSBoolean;

  constructor(descriptor?: CubePropsDescriptor) {
    super();
    this.materialId = new PSMaterialItem(descriptor?.materialId);
    this.castShadows = new PSBoolean(descriptor?.castShadows, true);
  }

  toDescriptor(overridesOnly: boolean) {
    const castShadows = this.castShadows.toDescriptor(overridesOnly);
    return removeUndefinedKeys({ castShadows, materialId: this.materialId.toDescriptor(overridesOnly) });
  }
}
