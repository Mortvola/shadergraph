import React from 'react';
import ProbeControls from '../Scene/ProbeControls';
import { observer } from 'mobx-react-lite';
import { probeTarget } from '../Properties/Editing';
import { ComponentType } from '../Renderer/Types';
import type ReflectionProbeProps from '../Renderer/Properties/ReflectionProbeProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { CheckboxField, NumberField } from './Fields/Controls';
import { inspectorField } from './Fields/Metadata';
import styles from './Inspector.module.scss';

const probe = ComponentType.ReflectionProbe;
const enabled = inspectorField(probe, 'enabled', { label: 'Enabled' }, probeTarget);
const numbers = [
  inspectorField(probe, 'sizeX', { label: 'Size X' }, probeTarget),
  inspectorField(probe, 'sizeY', { label: 'Size Y' }, probeTarget),
  inspectorField(probe, 'sizeZ', { label: 'Size Z' }, probeTarget),
  inspectorField(probe, 'fadeDistance', { label: 'Fade Distance' }, probeTarget),
  inspectorField(probe, 'intensity', { label: 'Intensity' }, probeTarget),
];

export default observer(function ReflectionProbe({ owner, node }: { owner: ReflectionProbeProps; node: SceneNode }) {
  const row = { owner, node, className: styles.lightRow };
  const { scene } = node;
  const isolated = scene.rootStack.length !== 1;
  const selected = !isolated && scene.activeProbeNode === node;
  return <div>
    <div className={styles.cameraSelection}>
      {selected && <strong>Active Reflection Probe</strong>}
      <button type="button" disabled={isolated || scene.sceneHistoryPending}
        onClick={() => void scene.setActiveProbe(selected ? null : node)}>
        {selected ? 'Clear Active Probe' : 'Make Active Probe'}
      </button>
      {isolated && <small>Return to the scene to choose an active probe.</small>}
    </div>
    {selected && scene.probeRuntime && <ProbeControls runtime={scene.probeRuntime} />}
    {!isolated && !scene.activeProbe && <small>Active reflection probe · Unassigned</small>}
    <CheckboxField {...row} spec={enabled} />
    {numbers.map(spec => <NumberField key={spec.propertyPath} {...row} spec={spec} />)}
    <small>Size uses world units along the world axes. Rotation and scale do not change the box.</small>
  </div>;
});
