import React from 'react';
import { runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import ColorPicker from '../../Color/ColorPicker';
import GradientEditor, { type GradientHistory } from '../../Color/GradientEditor';
import { PSColorType } from '../../Renderer/ParticleSystem/Types';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import type SceneNode from '../../Scene/Types/SceneNode';
import { useInspectorField } from '../Fields/Binding';
import type { particleFields } from '../Fields/ParticleFields';
import Property from '../Property';
import PSColorTypeSelector from './PSColorTypeSelector';

const PSColorInput = observer(function PSColorInput({ node, owner, spec }: {
  node: SceneNode;
  owner: ParticleSystemProps;
  spec: typeof particleFields.startColor;
}) {
  const field = useInspectorField(node, spec, owner);
  const value = spec.source(owner);
  const history: GradientHistory = {
    locked: field.readOnly,
    begin: field.begin,
    cancel: field.cancel,
    commit: field.commit,
    step(direction) {
      if (!field.readOnly) void node.scene.stepSceneHistory(direction);
    },
    edit(mutation, discrete = false) {
      if (field.readOnly || (!field.previewing && !field.begin())) return;
      const result = runInAction(mutation);
      if (!field.previewApplied()) {
        field.cancel();
        return;
      }
      if (discrete) field.commit();
      return result;
    },
  };

  const picker = (index: 0 | 1) => (
    <ColorPicker value={value.color[index]} useAlpha useHdr disabled={field.readOnly}
      ariaLabel={spec.label + ' ' + (index + 1)}
      onGestureStart={field.begin} onGestureEnd={cancelled => cancelled ? field.cancel() : field.commit()}
      onEditEnd={field.commit} onEditCancel={field.cancel} onHistoryStep={history.step}
      onChange={color => {
        if (!field.previewing && !field.begin()) return;
        const next = field.value;
        next.color[index] = [...color];
        if (!field.preview(next)) field.cancel();
      }} />
  );

  return (
    <Property key={field.key} label={spec.label} property={field} actions={field.actions}
      sceneNode={node} componentType={spec.componentType} propertyPath={spec.propertyPath}>
      <div style={{ display: 'flex', columnGap: '0.25rem' }}>
        {value.style === PSColorType.Constant || value.style === PSColorType.Random ? (
          <>{picker(0)}{value.style === PSColorType.Random && picker(1)}</>
        ) : (
          <GradientEditor value={value.gradients[0]} history={history}
            second={value.style === PSColorType.RandomGradient ? value.gradients[1] : undefined} />
        )}
        <PSColorTypeSelector value={value.style} disabled={field.readOnly}
          onChange={type => field.set({ ...field.value, type })} />
      </div>
    </Property>
  );
});

export default PSColorInput;
