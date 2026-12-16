import { cubeProperties } from '../../Properties/Components';
import type { OverrideDescriptorOf } from '../../Properties/Schema';
import CubeRuntime from '../CubeRuntime';
import PropsBase from './PropsBase';
import { removeUndefinedKeys } from './Types';
import { PSBoolean, PSMaterialItem } from './Property';

export type CubePropsDescriptor = OverrideDescriptorOf<typeof cubeProperties>;
const fields = cubeProperties.fields;

export default class CubeProps extends PropsBase {
  readonly runtime: CubeRuntime;
  readonly materialId: PSMaterialItem;
  readonly castShadows: PSBoolean;

  constructor(descriptor?: CubePropsDescriptor) {
    super();
    this.materialId = new PSMaterialItem(descriptor?.materialId);
    this.castShadows = new PSBoolean(descriptor?.castShadows, fields.castShadows.defaultValue);
    this.runtime = new CubeRuntime(this.materialId.get(), this.castShadows.get());
  }

  resetRuntime() {
    this.runtime.materialId = this.materialId.get();
    this.runtime.castShadows = this.castShadows.get();
  }

  applyModifications(patch: CubePropsDescriptor, override: boolean, reset = false) {
    if (reset || Object.hasOwn(patch, 'materialId')) {
      this.materialId.replace(patch.materialId, override);
      this.runtime.materialId = patch.materialId;
    }
    if (reset || patch.castShadows !== undefined) {
      const value = patch.castShadows ?? fields.castShadows.defaultValue;
      this.castShadows.replace(value, override);
      this.runtime.castShadows = value;
    }
  }

  toDescriptor(overridesOnly: boolean) {
    const castShadows = this.castShadows.toDescriptor(overridesOnly);
    return removeUndefinedKeys({ castShadows, materialId: this.materialId.toDescriptor(overridesOnly) });
  }
}
