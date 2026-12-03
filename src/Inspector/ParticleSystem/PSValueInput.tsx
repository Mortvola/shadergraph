import React from 'react';
import NumberInput from '../NumberInput';
import PSValueTypeSelector from './PSValueTypeSelector';
import { PSValueType } from '../../Renderer/ParticleSystem/Types';
import type PSValue from '../../Renderer/Properties/PSValue';
import { observer } from 'mobx-react-lite';
import CurveEditor from '../../Color/CurveEditor';
import type SceneNode from '../../Scene/Types/SceneNode';

type PropsType = {
  value: PSValue,
  onFocus?: () => void,
  onBlur?: () => void,
  sceneNode: SceneNode,
}

const PSValueInput: React.FC<PropsType> = observer(({
  value,
  onFocus,
  onBlur,
  sceneNode,
}) => {
  const isOverride = !sceneNode.sceneObject.isTopLevel;

  const handleMinChange = (min: number) => {
    value.value = { value: [min, value.value[1]], override: isOverride }
  }

  const handleMaxChange = (max: number) => {
    value.value = { value: [value.value[0], max], override: isOverride }
  }

  const handleTypeChange = (newValue: PSValueType) => {
    value.valueType = { value: newValue, override: isOverride }
  }

  const handleRangeChange = (range: [number, number]) => {
    value.curveRange = { value: range, override: isOverride };
  }

  return (
    <div style={{ display: 'flex', columnGap: '0.25rem' }}>
      {
        (
          () => {
            switch (value.valueType) {
              case PSValueType.Constant:
              case PSValueType.Random:
                return (
                  <NumberInput
                    value={value.value[0]}
                    onChange={handleMinChange}
                    onFocus={onFocus}
                    onBlur={onBlur}
                  />
                )

              case PSValueType.Curve:
                return (
                  <CurveEditor
                    value={value.curve[0]}
                    isOverride={isOverride}
                    range={value.curveRange}
                    onRangeChange={handleRangeChange}
                  />
                )
            }

            return null;
          }
        )()
      }
      {
        (
          () => {
            switch (value.valueType) {
              case PSValueType.Random:
                return (
                  <NumberInput
                    value={value.value[1]}
                    onChange={handleMaxChange}
                    onFocus={onFocus}
                    onBlur={onBlur}
                  />
                )
            }

            return null;
          }
        )()
      }
      <PSValueTypeSelector value={value.valueType} onChange={handleTypeChange} />
    </div>
  )
})

export default PSValueInput;