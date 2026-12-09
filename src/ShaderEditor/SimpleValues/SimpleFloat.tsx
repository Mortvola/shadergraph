import React from 'react';
import { observer } from 'mobx-react-lite';
import Float from '../Float';
import type { ValueInterface } from '../../Renderer/ShaderBuilder/Types';

type PropsType = {
  value: ValueInterface,
  onChange: () => void,
}

const SimpleFloat: React.FC<PropsType> = observer(({
  value,
  onChange,
}) => {
  const handleChange = (newValue: number, _index?: number) => {
    value.value = newValue;

    onChange();
  }

  return (
    typeof value.value === 'number'
      ? (
        <Float
          value={value.value}
          onChange={handleChange}
        />
      )
      : null
  )
});

export default SimpleFloat;
