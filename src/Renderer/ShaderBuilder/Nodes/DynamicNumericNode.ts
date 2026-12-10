import type { DataType, GraphNodeDescriptor, NodeType } from '../GraphDescriptor';
import OperationNode from '../OperationNode';
import DynamicNumericInput from '../Ports/DynamicNumericInput';
import OutputPort from '../Ports/OutputPort';
import { getPreviewWidth } from '../Types';

const numericTypes: DataType[] = ['float', 'vec2f', 'vec3f', 'vec4f'];

class DynamicNumericNode extends OperationNode {
  constructor(type: NodeType, operation: string, descriptor?: GraphNodeDescriptor) {
    super(type, type, descriptor?.id);
    this.operation = operation;
    this.inputPorts = [new DynamicNumericInput(this, 'A'), new DynamicNumericInput(this, 'B')];
    this.outputPort = [new OutputPort(this, 'float', 'result')];
  }

  private readonly operation: string;

  getDataType(): DataType {
    const widths = this.inputPorts.map((port) => port.edge ? getPreviewWidth(port.edge.getDataType()) : 0);
    return numericTypes[Math.max(1, ...widths) - 1];
  }

  getExpression(editMode: boolean): [string, DataType] {
    const [a, b] = this.inputPorts.map((port) => port.getValue(editMode)[0]);
    return [`${this.operation}(${a}, ${b})`, this.getDataType()];
  }
}

export default DynamicNumericNode;
