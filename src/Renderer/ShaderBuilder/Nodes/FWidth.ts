import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class FWidth extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('FWidth', 'fwidth', descriptor, ['input']);
  }
}

export default FWidth;
