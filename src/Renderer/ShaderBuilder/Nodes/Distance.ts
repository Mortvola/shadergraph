import type { DataType, GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Distance extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Distance', ([a, b], type) => (
      type === 'float' ? `abs((${a}) - (${b}))` : `distance(${a}, ${b})`
    ), descriptor);
  }

  getDataType(): DataType {
    return 'float';
  }
}

export default Distance;
