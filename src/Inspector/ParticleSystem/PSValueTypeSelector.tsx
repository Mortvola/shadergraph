import React from 'react';
import { PSValueType } from '../../Renderer/ParticleSystem/Types';
import { observer } from 'mobx-react-lite';
import Dropdown from 'react-bootstrap/Dropdown';
import styles from './ParticleSystem.module.scss';
import { CheckIcon } from 'lucide-react';

type PropsType = {
  value: PSValueType
  disabled?: boolean,
  onChange: (value: PSValueType) => void,
}

const PSValueTypeSelector: React.FC<PropsType> = observer(({
  value,
  onChange,
  disabled,
}) => {
  const id = React.useId();
  const handleSelect = (value: string | null) => {
    if (value !== null) {
      onChange(value as PSValueType)
    }
  }

  const renderItem = (currentValue: PSValueType, eventKey: PSValueType, label: string) => {
    return (
      <Dropdown.Item eventKey={eventKey}>
        {
          currentValue === eventKey
            ? <CheckIcon size={16} />
            : <div style={{ width: '16px', display: 'inline-block' }} />
        }
        { label }
      </Dropdown.Item>
    )
  }

  return (
    <Dropdown className={styles.options} onSelect={handleSelect}>
      <Dropdown.Toggle variant="success" id={id} aria-label="Distribution mode" disabled={disabled} />

      <Dropdown.Menu>
        {
          renderItem(value, PSValueType.Constant, 'Constant')
        }
        {
          renderItem(value, PSValueType.Random, 'Random between two constants')
        }
        {
          renderItem(value, PSValueType.Curve, 'Curve')
        }
        {
          renderItem(value, PSValueType.RandomCurve, 'Random between two curves')
        }
      </Dropdown.Menu>
    </Dropdown>
  )
})

export default PSValueTypeSelector;
