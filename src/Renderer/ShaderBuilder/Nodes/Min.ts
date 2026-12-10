import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Min extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Min', 'min', descriptor);
  }
}

export default Min;
