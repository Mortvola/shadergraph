import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Power extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Power', 'pow', descriptor);
  }
}

export default Power;
