import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Max extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Max', 'max', descriptor);
  }
}

export default Max;
