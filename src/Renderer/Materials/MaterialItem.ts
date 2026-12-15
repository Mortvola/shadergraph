import { fieldId, resolveFields } from '../../Animation/Material';
import { observable, runInAction } from 'mobx';
import type { MaterialItemInterface } from '../../State/types';
import type { PropertyInterface } from '../ShaderBuilder/Types';
import type { MaterialManagerInterface, MaterialRecordDescriptor } from '../Types';
import type { ShaderDescriptor } from '../shaders/ShaderDescriptor';
import { shaderManager } from '../shaders/ShaderManager';
import Value from '../ShaderBuilder/Value';
import Entity from '../../State/Entity';

class MaterialItem extends Entity implements MaterialItemInterface {
  @observable
  accessor shaderId = -1;

  private shaderRequest = 0;

  @observable.ref
  accessor shaderDescriptor: ShaderDescriptor | undefined;

  syncShader(shader: ShaderDescriptor) {
    if (this.shaderDescriptor === shader) return;
    const fields = resolveFields(shader, this.properties);
    runInAction(() => {
      this.shaderDescriptor = shader;
      this.properties = fields.map(({ field, override }) => ({
        propertyId: fieldId(field), name: field.name, builtin: false,
        value: new Value(field.dataType, override?.value.value ?? field.value),
      }));
    });
  }

  @observable.ref
  accessor properties: PropertyInterface[] = [];

  onChange: (() => void) | null = null;

  materialManager: MaterialManagerInterface;

  constructor(
    materailManager: MaterialManagerInterface,
    descriptor?: MaterialRecordDescriptor,
    onChange: (() => void) | null = null,
  ) {
    super(-1, '')

    this.materialManager = materailManager;

    if (descriptor) {
      this.id = descriptor.id;
      this.name = descriptor.name;
      this.shaderId = descriptor.shaderId;
      this.properties = Array.isArray(descriptor.properties) ? descriptor.properties : [];
    }

    this.onChange = onChange;
  }

  toDescriptor(): MaterialRecordDescriptor {
    return ({
      id: this.id,
      name: this.name,
      shaderId: this.shaderId,
      properties: this.properties,
    })
  }

  async setShaderId(id: number) {
    const request = ++this.shaderRequest;
    if (id === this.shaderId) {
      return;
    }

    const shaderRecord = id === -1 ? undefined : await shaderManager.getShader(id).catch(() => undefined);
    if (request !== this.shaderRequest) {
      return;
    }
    if (id !== -1 && !shaderRecord) {
      throw new Error('Could not load the selected shader.');
    }

    runInAction(() => {
      this.shaderId = id;
      this.shaderDescriptor = shaderRecord?.descriptor;
      this.properties = (shaderRecord?.descriptor.properties ?? []).map((p) => ({
        propertyId: fieldId(p), name: p.name,
        value: new Value(p.dataType, p.value),
        builtin: false,
      }));
    });

    this.materialManager.refreshMaterial(this.id);
    await this.materialManager.saveItem(this);
  }
}

export default MaterialItem;
