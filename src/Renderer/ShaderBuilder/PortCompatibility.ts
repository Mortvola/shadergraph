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

  // Dynamic numeric inputs resolve to the narrowest connected vector width.
  if (input instanceof DynamicNumericInput) {
    return width > 0;
  }

  switch (node.type) {
    case 'NormalMap':
      return input.name === 'rgb' ? width >= 3 : type === 'float';

    case 'Display':
      if (input.name === 'normal') return width >= 3;
      return input.name === 'rgb' ? width > 0 : type === 'float';

    case 'Split':
      return width >= 2 && node.outputPort.every((port) =>
        !port.connected() || width >= 'rgba'.indexOf(port.name) + 1,
      );

    default:
      return input.getFixedNumericType() ? width > 0 : shaderType(input.dataType) === type;
  }
}
