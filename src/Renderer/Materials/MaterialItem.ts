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

  shaderDescriptor?: ShaderDescriptor;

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
      this.properties = descriptor.properties;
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
      this.properties = (shaderRecord?.descriptor.properties ?? []).map((p) => ({
        name: p.name,
        value: new Value(p.dataType, p.value),
        builtin: false,
      }));
    });

    await this.materialManager.saveItem(this);
  }
}

export default MaterialItem;
