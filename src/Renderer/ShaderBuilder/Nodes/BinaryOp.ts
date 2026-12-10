import type { GraphNodeDescriptor, NodeType } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class BinaryOp extends DynamicNumericNode {
  constructor(type: NodeType, operator: string, descriptor?: GraphNodeDescriptor) {
    super(type, ([a, b]) => `(${a}) ${operator} (${b})`, descriptor);
  }
}

export default BinaryOp;
