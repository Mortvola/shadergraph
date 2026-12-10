import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Fraction extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Fraction', 'fract', descriptor, ['input']);
  }
}

export default Fraction;
