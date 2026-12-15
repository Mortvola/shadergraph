import React from 'react';
import NumberInput from '../NumberInput';
import PSValueTypeSelector from './PSValueTypeSelector';
import { PSValueType, type PSValueDescriptor } from '../../Renderer/ParticleSystem/Types';
import type PSValue from '../../Renderer/Properties/PSValue';
import { observer } from 'mobx-react-lite';
import CurveEditor from '../../Color/CurveEditor';
import { ComponentType } from '../../Renderer/Types';
import type SceneNode from '../../Scene/Types/SceneNode';

type PropsType = {
  value: PSValue,
  onFocus?: () => void,
  onBlur?: () => void,
  onEditEnd?: () => void,
  readOnly?: boolean,
  historyPath?: readonly string[],
  historyDefault?: PSValueDescriptor,
  sceneNode: SceneNode,
}

const PSValueInput: React.FC<PropsType> = observer(({
  value,
  onFocus,
  onBlur,
  onEditEnd,
  readOnly,
  historyPath,
  historyDefault = {},
  sceneNode,
}) => {
  const { scene } = sceneNode;
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const tracked = historyPath !== undefined && !isOverride && !sceneNode.modifierNode;
  const locked = readOnly || (tracked && scene.sceneHistoryPending);
  const finishEdit = tracked ? () => scene.finishPropertyEdits() : onEditEnd;

  const saveDescriptor = (
    changes: Partial<PSValueDescriptor>, grouping: 'typing' | 'discrete', previewApplied = false,
  ) => {
    if (historyPath === undefined) {
      return;
    }
    const read = () => value.toDescriptor(false) ?? {};
    scene.setComponentProperty(sceneNode, {
      componentType: ComponentType.ParticleSystem,
      path: historyPath,
      grouping,
      previewApplied,
      defaultValue: historyDefault,
      field: { get: read, replace: (descriptor, override) => value.replaceDescriptor(descriptor, override) },
    }, { ...read(), ...changes });
  };

  const changeBound = (index: 0 | 1, bound: number) => {
    const bounds: [number, number] = [...value.value];
    bounds[index] = bound;
    if (tracked) {
      saveDescriptor({ value: bounds }, 'typing');
    } else {
      value.value = { value: bounds, override: isOverride };
    }
  };

  const handleTypeChange = (newValue: PSValueType) => {
    if (tracked) {
      saveDescriptor({ type: newValue }, 'discrete');
    } else {
      value.valueType = { value: newValue, override: isOverride };
    }
  };

  const handleRangeChange = (range: [number, number]) => {
    if (tracked) {
      saveDescriptor({ curveRange: range }, 'typing');
    } else {
      value.curveRange = { value: range, override: isOverride };
    }
  };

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
                    onChange={(bound) => changeBound(0, bound)}
                    onFocus={onFocus}
                    onBlur={onBlur}
                    onEditEnd={finishEdit}
                    readOnly={locked}
                  />
                )

              case PSValueType.Curve:
              case PSValueType.RandomeCurve:
                return (
                  <CurveEditor
                    value={value.curve[0]}
                    secondCurve={value.valueType === PSValueType.RandomeCurve ? value.curve[1] : undefined}
                    isOverride={isOverride}
                    range={value.curveRange}
                    onRangeChange={handleRangeChange}
                    onRangeEditEnd={tracked ? finishEdit : undefined}
                    onCurveCommit={tracked ? () => saveDescriptor({}, 'discrete', true) : undefined}
                    disabled={locked}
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
                    onChange={(bound) => changeBound(1, bound)}
                    onFocus={onFocus}
                    onBlur={onBlur}
                    onEditEnd={finishEdit}
                    readOnly={locked}
                  />
                )
            }

            return null;
          }
        )()
      }
      <PSValueTypeSelector value={value.valueType} onChange={handleTypeChange} disabled={locked} />
    </div>
  )
})

export default PSValueInput;