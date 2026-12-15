import React from 'react';
import NumberInput from '../NumberInput';
import PSValueTypeSelector from './PSValueTypeSelector';
import {
  PARTICLE_VALUE_3D_DEFAULT, PSValueType, type PSValue3DDescriptor, type PSValueDescriptor,
} from '../../Renderer/ParticleSystem/Types';
import type PSValue3D from '../../Renderer/Properties/PSValue3D';
import { observer } from 'mobx-react-lite';
import CurveEditor from '../../Color/CurveEditor';
import Checkbox from '../../ShaderEditor/Controls/Checkbox';
import RangeInput from './RangeInput';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';
import styles from './PSValue3DInput.module.scss';

type PropsType = {
  value: PSValue3D,
  sceneNode: SceneNode,
  historyPath?: readonly string[],
}

type Axis = 0 | 1 | 2;
const axisLabels = ['X', 'Y', 'Z'] as const;

const PSValue3DInput: React.FC<PropsType> = observer(({ value, sceneNode, historyPath }) => {
  const { scene } = sceneNode;
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const tracked = historyPath !== undefined && !isOverride && !sceneNode.modifierNode;
  const locked = tracked && scene.sceneHistoryPending;
  const finishEdit = tracked ? () => scene.finishPropertyEdits() : undefined;
  const read = () => value.toDescriptor(false) ?? PARTICLE_VALUE_3D_DEFAULT;

  const saveDescriptor = (
    changes: Partial<PSValue3DDescriptor>, grouping: 'typing' | 'discrete', previewApplied = false,
  ) => {
    if (!historyPath) {
      return;
    }
    scene.setComponentProperty(sceneNode, {
      componentType: ComponentType.ParticleSystem,
      path: historyPath,
      grouping,
      previewApplied,
      defaultValue: PARTICLE_VALUE_3D_DEFAULT,
      field: { get: read, replace: (descriptor, override) => value.replaceDescriptor(descriptor, override) },
    }, { ...read(), ...changes });
  };

  const saveAxis = (axis: Axis, changes: Partial<PSValueDescriptor>) => {
    const values = read().values;
    values[axis] = { ...values[axis], ...changes };
    saveDescriptor({ values }, 'typing');
  };

  const changeBounds = (axis: Axis, range: [number, number]) => {
    if (tracked) {
      saveAxis(axis, { value: range });
    } else {
      value.values[axis].value = { value: range, override: isOverride };
    }
  };

  const changeCurveRange = (axis: Axis, range: [number, number]) => {
    if (tracked) {
      saveAxis(axis, { curveRange: range });
    } else {
      value.values[axis].curveRange = { value: range, override: isOverride };
    }
  };

  const changeAxes = (separateAxes: boolean) => {
    if (tracked) {
      saveDescriptor({ separateAxes }, 'discrete');
    } else {
      value.separateAxes = { value: separateAxes, override: isOverride };
    }
  };

  const changeType = (type: PSValueType) => {
    if (tracked) {
      saveDescriptor({ type }, 'discrete');
    } else {
      value.style = { value: type, override: isOverride };
    }
  };

  const renderAxis = (axis: Axis) => {
    const field = value.values[axis];
    switch (value.style) {
      case PSValueType.Constant:
        return (
          <NumberInput
            ariaLabel={value.separateAxes ? axisLabels[axis] : 'Shared value'}
            value={field.value[0]}
            onChange={(next) => changeBounds(axis, [next, field.value[1]])}
            onEditEnd={finishEdit}
            readOnly={locked}
          />
        );
      case PSValueType.Random:
        return (
          <RangeInput
            value={field}
            isOverride={isOverride}
            onChange={tracked ? (range) => changeBounds(axis, range) : undefined}
            onEditEnd={finishEdit}
            readOnly={locked}
          />
        );
      case PSValueType.Curve:
      case PSValueType.RandomeCurve:
        return (
          <CurveEditor
            axis={value.separateAxes ? axisLabels[axis] : undefined}
            value={field.curve[0]}
            secondCurve={value.style === PSValueType.RandomeCurve ? field.curve[1] : undefined}
            isOverride={isOverride}
            range={field.curveRange}
            onRangeChange={(range) => changeCurveRange(axis, range)}
            onRangeEditEnd={finishEdit}
            onCurveCommit={tracked ? () => saveDescriptor({}, 'discrete', true) : undefined}
            disabled={locked}
          />
        );
      default:
        return null;
    }
  };

  const axes: Axis[] = value.separateAxes ? [0, 1, 2] : [0];
  return (
    <div className={`${styles.layout} ${value.separateAxes ? styles.triple : ''}`}>
      <Checkbox value={value.separateAxes} label="3D" onChange={changeAxes} disabled={locked} />
      {axes.map((axis) => <React.Fragment key={axis}>{renderAxis(axis)}</React.Fragment>)}
      <PSValueTypeSelector value={value.style} onChange={changeType} disabled={locked} />
    </div>
  );
});

export default PSValue3DInput;
