import type { DataType } from './GraphDescriptor';
import type { InputPortInterface, OutputPortInterface } from './Types';
import { getLength } from './Types';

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

  const peersAccept = (matches: (peer: DataType) => boolean) => node.inputPorts.every((port) =>
    port === input || !port.edge || matches(shaderType(port.edge.getDataType())),
  );

  switch (node.type) {
    case 'Display':
      return input.name === 'rgb' ? width > 0 : type === 'float';

    case 'Preview':
    case 'FWidth':
    case 'Fraction':
    case 'Inverse':
      return width > 0;

    case 'Split':
      return width >= 2 && node.outputPort.every((port) =>
        !port.connected() || width >= 'rgba'.indexOf(port.name) + 1,
      );

    case 'Add':
    case 'Subtract':
    case 'Multiply':
    case 'Divide':
      return width > 0 && peersAccept((peer) => peer === type || peer === 'float' || type === 'float');

    case 'Clamp':
    case 'Distance':
    case 'Max':
    case 'Min':
    case 'Power':
    case 'Step':
      return width > 0 && peersAccept((peer) => peer === type);

    case 'Lerp': {
      const [a, b, factor] = node.inputPorts;
      if (input === factor && type === 'float') {
        return true;
      }
      const operands = input === factor ? [a, b] : [input === a ? b : a, factor];
      return width > 0 && operands.every((port) => {
        if (!port.edge) {
          return true;
        }
        const peer = shaderType(port.edge.getDataType());
        return peer === type || (port === factor && peer === 'float');
      });
    }

    default:
      return shaderType(input.dataType) === type;
  }
}
