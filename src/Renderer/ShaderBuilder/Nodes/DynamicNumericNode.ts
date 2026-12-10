import type { DataType, GraphNodeDescriptor, NodeType } from '../GraphDescriptor';
import OperationNode from '../OperationNode';
import DynamicNumericInput from '../Ports/DynamicNumericInput';
import OutputPort from '../Ports/OutputPort';
import { getPreviewWidth } from '../Types';

const numericTypes: DataType[] = ['float', 'vec2f', 'vec3f', 'vec4f'];

type NumericOperation = string | ((operands: string[], type: DataType) => string);

class DynamicNumericNode extends OperationNode {
  constructor(
    type: NodeType,
    private readonly operation: NumericOperation,
    descriptor?: GraphNodeDescriptor,
    inputNames = ['A', 'B'],
  ) {
    super(type, type, descriptor?.id);
    this.inputPorts = inputNames.map((name) => new DynamicNumericInput(this, name, () => this.getOperandType()));
    this.outputPort = [new OutputPort(this, 'float', 'result')];
  }

  protected getOperandType(): DataType {
    const vectorWidths = this.inputPorts
      .map((port) => port.edge ? getPreviewWidth(port.edge.getDataType()) : 0)
      .filter((width) => width > 1);
    return vectorWidths.length
      ? numericTypes[Math.min(...vectorWidths) - 1]
      : 'float';
  }

  getDataType(): DataType {
    return this.getOperandType();
  }

  getExpression(editMode: boolean): [string, DataType] {
    const operands = this.inputPorts.map((port) => port.getValue(editMode)[0]);
    const expression = typeof this.operation === 'string'
      ? `${this.operation}(${operands.join(', ')})`
      : this.operation(operands, this.getOperandType());
    return [expression, this.getDataType()];
  }
}

export default DynamicNumericNode;
