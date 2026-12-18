import type { DataType, GraphNodeDescriptor } from '../GraphDescriptor';
import OperationNode from '../OperationNode';
import InputPort from '../Ports/InputPort';
import OutputPort from '../Ports/OutputPort';

export default class NormalMap extends OperationNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('NormalMap', 'Normal Map', descriptor?.id);
    this.inputPorts = [
      new InputPort(this, 'vec3f', 'rgb'),
      new InputPort(this, 'float', 'strength'),
      new InputPort(this, 'float', 'invertGreen'),
    ];
    this.inputPorts[0].value!.value = [0.5, 0.5, 1];
    this.inputPorts[1].value!.value = 1;
    this.outputPort = [new OutputPort(this, 'vec3f', 'normal')];
  }

  getDataType(): DataType {
    return 'vec3f';
  }

  getExpression(editMode: boolean): [string, DataType] {
    const args = this.inputPorts.map(port => port.getValue(editMode)[0]);
    return [`decodeNormalMap(${args.join(', ')})`, 'vec3f'];
  }
}
