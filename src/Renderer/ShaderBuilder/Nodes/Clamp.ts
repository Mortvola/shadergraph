import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Clamp extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Clamp', 'clamp', descriptor, ['A', 'B', 'C']);
  }
}

export default Clamp;
