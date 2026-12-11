import React from 'react';
import { SpaceType } from '../../Renderer/ParticleSystem/Types';
import { observer } from 'mobx-react-lite';
import styles from './PSSpaceTypeSelector.module.scss'

type PropsType = {
  value: SpaceType,
  disabled?: boolean,
  onChange?: (value: SpaceType) => void,
}

const PSSpaceTypeSelector: React.FC<PropsType> = observer(({
  value,
  onChange,
  disabled,
}) => {
  const handleChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    if (onChange) {
      onChange(event.target.value as SpaceType);
    }
  }

  return (
    <select className={styles.layout} value={value} onChange={handleChange} disabled={disabled}>
      <option value={SpaceType.Local}>Local</option>
      <option value={SpaceType.World}>World</option>
    </select>
  )
})

export default PSSpaceTypeSelector;
