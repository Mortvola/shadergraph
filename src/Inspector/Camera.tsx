import React from 'react';
import { observer } from 'mobx-react-lite';
import { cameraTarget } from '../Properties/Editing';
import { ComponentType } from '../Renderer/Types';
import { effectiveClips, validClipRange } from '../Renderer/CameraRuntime';
import type CameraProps from '../Renderer/Properties/CameraProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { EnumField, NumberField } from './Fields/Controls';
import { inspectorField } from './Fields/Metadata';
import styles from './Inspector.module.scss';

const camera = ComponentType.Camera;
export const cameraFields = {
  projection: inspectorField(camera, 'projection', { label: 'Projection' }, cameraTarget),
  fieldOfView: inspectorField(camera, 'fieldOfView', {
    label: 'Field of View (°)', tooltip: 'Vertical angle from 1° to 179°',
    visible: owner => owner.projection.get() === 'Perspective',
  }, cameraTarget),
  orthographicSize: inspectorField(camera, 'orthographicSize', {
    label: 'Orthographic Size', tooltip: 'Half the visible height in scene units',
    visible: owner => owner.projection.get() === 'Orthographic',
  }, cameraTarget),
  nearClip: inspectorField(camera, 'nearClip', { label: 'Near Clip' }, cameraTarget),
  farClip: inspectorField(camera, 'farClip', { label: 'Far Clip' }, cameraTarget),
};

export default observer(function Camera({ owner, node }: { owner: CameraProps; node: SceneNode }) {
  const row = { owner, node, className: styles.lightRow };
  const settings = owner.settings;
  const clips = effectiveClips(settings);
  return <div>
    <EnumField {...row} spec={cameraFields.projection} />
    <NumberField {...row} spec={cameraFields.fieldOfView} />
    <NumberField {...row} spec={cameraFields.orthographicSize} />
    <NumberField {...row} spec={cameraFields.nearClip} />
    <NumberField {...row} spec={cameraFields.farClip} />
    {!validClipRange(settings)
      ? <small role="alert">Conflicting clip planes. Rendering from {clips.nearClip} to {clips.farClip}.</small>
      : settings.nearClip <= 0 && <small role="status">Set Near Clip above zero to use Perspective.</small>}
  </div>;
});
