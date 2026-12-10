import type { GraphNodeDescriptor } from '../GraphDescriptor';
import DynamicNumericNode from './DynamicNumericNode';

class Inverse extends DynamicNumericNode {
  constructor(descriptor?: GraphNodeDescriptor) {
    super('Inverse', ([value], type) => {
      const one = type === 'float' ? '1.0' : `${type}(1.0)`;
      return `${one} / (${value})`;
    }, descriptor, ['Value']);
  }
}

export default Inverse;
