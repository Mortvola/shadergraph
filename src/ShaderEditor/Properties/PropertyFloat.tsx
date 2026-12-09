import React from 'react';
import { observer } from 'mobx-react-lite';
import Float from '../Float';
import type { ValueType } from '../../Renderer/ShaderBuilder/GraphDescriptor';

type PropsType = {
  node: { value: ValueType },
  onChange: (value: number) => void,
}

const PropertyFloat: React.FC<PropsType> = observer(({ node, onChange }) => (
  <Float value={Number(node.value)} onChange={onChange} compact={false} />
));

export default PropertyFloat;
