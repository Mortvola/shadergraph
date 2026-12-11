import React from 'react';
import NumberInput from '../NumberInput';
import type PSValue2 from '../../Renderer/Properties/PSValue2';
import styles from './PSValue3DInput.module.scss';

type PropsType = {
  value: PSValue2,
  isOverride: boolean,
  onChange?: (range: [number, number]) => void,
  onEditEnd?: () => void,
  readOnly?: boolean,
}

const RangeInput: React.FC<PropsType> = ({
  value,
  isOverride,
  onChange,
  onEditEnd,
  readOnly,
}) => {
  const changeBound = (index: 0 | 1, bound: number) => {
    const range: [number, number] = [...value.value];
    range[index] = bound;
    if (onChange) {
      onChange(range);
    } else {
      value.value = { value: range, override: isOverride };
    }
  };

  return (
    <div className={styles.range}>
      <NumberInput
        value={value.value[0]}
        onChange={(min) => changeBound(0, min)}
        onEditEnd={onEditEnd}
        readOnly={readOnly}
      />
      <NumberInput
        value={value.value[1]}
        onChange={(max) => changeBound(1, max)}
        onEditEnd={onEditEnd}
        readOnly={readOnly}
      />
    </div>
  )
}

export default RangeInput;
