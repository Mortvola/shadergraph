import type { GraphNodeDescriptor } from '../GraphDescriptor';
import BinaryOp from './BinaryOp';

class Divide extends BinaryOp {
  constructor(nodeDescriptor?: GraphNodeDescriptor) {
    super('Divide', '/', nodeDescriptor);
  }
}

export default Divide;
