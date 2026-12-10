import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Lerp extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Lerp', 'mix', descriptor, ['A', 'B', 'T']);
  }
}

export default Lerp;
