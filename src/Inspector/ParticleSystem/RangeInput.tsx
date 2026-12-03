import React from 'react';
import NumberInput from '../NumberInput';
import type PSValue2 from '../../Renderer/Properties/PSValue2';
import styles from './PSValue3DInput.module.scss';

type PropsType = {
  value: PSValue2,
  isOverride: boolean,
}

const RangeInput: React.FC<PropsType> = ({
  value,
  isOverride,
}) => {
  const handleMinChange = (min: number) => {
    value.value = { value: [min, value.value[1]], override: isOverride }
  }

  const handleMaxChange = (max: number) => {
    value.value = { value: [value.value[0], max], override: isOverride }
  }

  return (
    <div className={styles.range}>
      <NumberInput
        value={value.value[0]}
        onChange={handleMinChange}
      />
      <NumberInput
        value={value.value[1]}
        onChange={handleMaxChange}
      />
    </div>
  )
}

export default RangeInput;
