import { makeObservable, observable } from 'mobx';
import type { GraphEdgeInterface, GraphNodeInterface, InputPortInterface, ValueInterface } from '../Types';
import Port from './Port';
import Value from '../Value';
import type { DataType } from '../GraphDescriptor';
import { convertNumeric, getNumericType } from '../NumericConversion';

let constantNameId = 0;

const getConstantName = (): string => {
  const name = `const${constantNameId}`

  constantNameId += 1;

  return name;
}

export const resetConstantNames = () => {
  constantNameId = 0;
}

class InputPort extends Port implements InputPortInterface {
  edge: GraphEdgeInterface | null = null;

  value?: Value;

  constantName = getConstantName(); // used for temporary var names for the "constants" attached to an input port

  constructor(node: GraphNodeInterface, dataType: DataType, name: string) {
    super(node, dataType, name);

    switch (dataType) {
      case 'float':
        this.value = new Value(dataType, 0);
        break;

      case 'vec2f':
        this.value = new Value(dataType, [0, 0]);
        break;

      case 'vec3f':
        this.value = new Value(dataType, [0, 0, 0]);
        break;

      case 'vec4f':
        this.value = new Value(dataType, [0, 0, 0, 0]);
        break;

      case 'uv':
        this.value = new Value(dataType, 0);
        break;
    }

    makeObservable(this, {
      edge: observable,
    })
  }

  getDataType(): DataType {
    if (this.edge) {
      return this.getFixedNumericType() ?? this.edge.getDataType();
    }

    return this.dataType
  }

  getVarName(): [string, DataType] {
    return this.edge ? this.convertConnectedValue(this.edge.getVarName()) : ['', this.getDataType()];
  }

  getFixedNumericType(): DataType | undefined {
    switch (this.node.type) {
      case 'Display':
      case 'Preview':
      case 'Split':
        return undefined;
      default:
        return getNumericType(this.dataType);
    }
  }

  private convertConnectedValue(value: [string, DataType]): [string, DataType] {
    const target = this.getFixedNumericType();
    return target ? convertNumeric(...value, target) : value;
  }

  getDefaultValue(): ValueInterface | undefined {
    return this.value;
  }

  getValue(editMode: boolean): [string, DataType] {
    if (this.edge) {
      return this.convertConnectedValue(this.edge.getValue(editMode));
    }

    const value = this.getDefaultValue();
    if (value !== undefined) {
      if (editMode && value.dataType !== 'uv') {
        return [`fragProperties.${this.constantName}`, value.dataType];
      }

      return value.getValueString();
    }

    return ['', this.dataType];
  }

  connected() {
    return this.edge !== null;
  }

  unlink() {
    this.edge = null;
    this.node.notify()
  }
}

export default InputPort;
