import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Step extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Step', 'step', descriptor);
  }
}

export default Step;
