import type { DataType } from './GraphDescriptor';
import type { InputPortInterface, OutputPortInterface } from './Types';
import { getLength } from './Types';
import DynamicNumericInput from './Ports/DynamicNumericInput';

const shaderType = (type: DataType): DataType => {
  if (type === 'color' || type === 'rgba') {
    return 'vec4f';
  }
  return type === 'uv' ? 'vec2f' : type;
};

export function acceptsConnection(output: OutputPortInterface, input: InputPortInterface): boolean {
  const type = shaderType(output.getDataType());
  const width = getLength(type);
  const node = input.node;

  if (output.node.type === 'Split') {
    const requiredWidth = 'rgba'.indexOf(output.name) + 1;
    if (getLength(shaderType(output.node.inputPorts[0].getDataType())) < requiredWidth) {
      return false;
    }
  }

  // Check against the node's other connected dynamic inputs.
  // Vector widths must match, and scalars can broadcast to that width.
  if (input instanceof DynamicNumericInput) {
    return width > 0 && node.inputPorts.every((port) => {
      if (port === input || !(port instanceof DynamicNumericInput) || !port.edge) {
        return true;
      }
      const peer = shaderType(port.edge.getDataType());
      return getLength(peer) > 0 && (peer === type || peer === 'float' || type === 'float');
    });
  }

  switch (node.type) {
    case 'Display':
      return input.name === 'rgb' ? width > 0 : type === 'float';

    case 'Preview':
      return width > 0;

    case 'Split':
      return width >= 2 && node.outputPort.every((port) =>
        !port.connected() || width >= 'rgba'.indexOf(port.name) + 1,
      );

    default:
      return shaderType(input.dataType) === type;
  }
}
