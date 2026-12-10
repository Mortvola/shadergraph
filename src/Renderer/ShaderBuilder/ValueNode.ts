import type { DataType, ValueDescriptor } from './GraphDescriptor';
import GraphNode from './GraphNode';
import OutputPort from './Ports/OutputPort';
import { getLength, type ValueInterface, type ValueNodeInterface } from './Types';

class ValueNode extends GraphNode implements ValueNodeInterface {
  static readonly outputName = 'value';

  value: ValueInterface;

  constructor(value: ValueInterface, id?: number) {
    super('value', id);

    this.outputPort = [new OutputPort(this, value.dataType, ValueNode.outputName)];

    this.value = value;
  }

  createDescriptor(includeConnectedDefaults = false): ValueDescriptor {
    return ({
      ...super.createDescriptor(includeConnectedDefaults),
      dataType: this.value.dataType,
      value: this.value.value,
    })
  }

  getDataType(): DataType {
    return this.value.dataType
  }

  getName(): string {
    const type = this.getDataType();
    if (type === 'float') {
      return 'Float';
    }
    return type === 'vec2f' || type === 'vec3f' || type === 'vec4f'
      ? `Vector ${getLength(type)}`
      : super.getName();
  }

  getExpression(_editMode: boolean): [string, DataType] {
    return this.value.getValueString() ?? ['', this.getDataType()];
  }
}

export default ValueNode;
