import type { DataType, ValueType } from '../GraphDescriptor';
import { getLength, getPreviewWidth, type GraphNodeInterface, type ValueInterface } from '../Types';
import Value from '../Value';
import InputPort from './InputPort';

class DynamicNumericInput extends InputPort {
  constructor(node: GraphNodeInterface, name: string, private readonly resolveType: () => DataType) {
    super(node, 'vec4f', name);
  }

  restoreDefault(value: ValueType) {
    if (typeof value === 'number') {
      this.value = new Value('vec4f', [value, value, value, value]);
    } else if (Array.isArray(value)) {
      this.value = new Value('vec4f', [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0, value[3] ?? 0]);
    }
  }

  getDataType(): DataType {
    return this.resolveType();
  }

  getDefaultValue(): ValueInterface {
    const dataType = this.getDataType();
    const stored = this.value!.value as number[];
    const read = (): ValueType => {
      switch (dataType) {
        case 'vec2f': return [stored[0], stored[1]];
        case 'vec3f': return [stored[0], stored[1], stored[2]];
        case 'vec4f': return [stored[0], stored[1], stored[2], stored[3]];
        default: return stored[0];
      }
    };
    return {
      dataType,
      get value() { return read(); },
      getValueString: () => new Value(dataType, read()).getValueString(),
    };
  }

  getValue(editMode: boolean): [string, DataType] {
    const [expression, type] = super.getValue(editMode);
    const resolved = this.getDataType();
    const width = getLength(resolved);
    if (type === 'float' && width > 1) {
      return [`${resolved}(${expression})`, resolved];
    }
    if (getPreviewWidth(type) > width) {
      return [`(${expression}).${'xyzw'.slice(0, width)}`, resolved];
    }
    return [expression, resolved];
  }
}

export default DynamicNumericInput;
