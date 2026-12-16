import React from 'react';
import { observer } from 'mobx-react-lite';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import type { PSValueDescriptor } from '../../Renderer/ParticleSystem/Types';
import type SceneNode from '../../Scene/Types/SceneNode';
import Checkbox from '../../ShaderEditor/Controls/Checkbox';
import { useInspectorField } from '../Fields/Binding';
import type { particleFields } from '../Fields/ParticleFields';
import Property from '../Property';
import { DistributionInput } from './PSValueInput';
import PSValueTypeSelector from './PSValueTypeSelector';
import styles from './PSValue3DInput.module.scss';

const axes = [0, 1, 2] as const;
const labels = ['X', 'Y', 'Z'] as const;

const PSValue3DInput = observer(function PSValue3DInput({ node, owner, spec }: {
  node: SceneNode;
  owner: ParticleSystemProps;
  spec: typeof particleFields.startSize;
}) {
  const field = useInspectorField(node, spec, owner);
  const value = spec.source(owner);
  const separate = value.separateAxes;
  const preview = (axis: typeof axes[number], changes: PSValueDescriptor) => {
    if (!field.previewing && !field.begin()) return;
    const next = field.value;
    next.values[axis] = { ...next.values[axis], ...changes };
    if (!field.preview(next)) field.cancel();
  };

  return (
    <Property key={field.key} label={spec.label} property={field} actions={field.actions}
      sceneNode={node} componentType={spec.componentType} propertyPath={spec.propertyPath}>
      <div className={styles.layout}>
        <Checkbox value={separate} label="3D" disabled={field.readOnly}
          onChange={separateAxes => field.set({ ...field.value, separateAxes })} />
        {axes.map(axis => (separate || axis === 0) && (
          <div key={axis} className={styles.axis}>
            {separate && <span>{labels[axis]}</span>}
            <div className={styles.inputs}>
              <DistributionInput value={value.values[axis]} mode={value.style}
                axis={separate ? labels[axis] : undefined} constantLabel={separate ? labels[axis] : 'Shared value'}
                isOverride={!field.isBase} readOnly={field.readOnly} history={field} onEditEnd={field.commit}
                onBounds={value => preview(axis, { value })} onRange={curveRange => preview(axis, { curveRange })} />
            </div>
          </div>
        ))}
        <PSValueTypeSelector value={value.style} disabled={field.readOnly}
          onChange={type => field.set({ ...field.value, type })} />
      </div>
    </Property>
  );
});

export default PSValue3DInput;
