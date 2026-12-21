import React from 'react';
import { observer } from 'mobx-react-lite';
import { cameraTarget } from '../Properties/Editing';
import { ComponentType } from '../Renderer/Types';
import { effectiveClips, validClipRange } from '../Renderer/CameraRuntime';
import type CameraProps from '../Renderer/Properties/CameraProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { EnumField, NumberField } from './Fields/Controls';
import { inspectorField } from './Fields/Metadata';
import CameraAlignment from './CameraAlignment';
import styles from './Inspector.module.scss';

const camera = ComponentType.Camera;
export const cameraFields = {
  colorPipeline: inspectorField(camera, 'colorPipeline', {
    label: 'Color Pipeline',
    tooltip: 'Linear HDR preserves bright values through blending and bloom before display conversion.',
  }, cameraTarget),
  exposureMode: inspectorField(camera, 'exposureMode', {
    label: 'Exposure Mode',
    tooltip: 'Automatic adjusts to scene brightness. Exposure (EV) then offsets the metered result.',
    visible: owner => owner.colorPipeline.get() === 'Linear HDR',
  }, cameraTarget),
  exposureEV: inspectorField(camera, 'exposureEV', {
    label: 'Exposure (EV)',
    tooltip: 'Adjust from −16 to +16 stops. Each added stop doubles brightness before display conversion.',
    visible: owner => owner.colorPipeline.get() === 'Linear HDR',
  }, cameraTarget),
  whiteBalanceK: inspectorField(camera, 'whiteBalanceK', {
    label: 'White Balance (K)',
    tooltip: 'Match the light temperature from 2000 to 12000 K. Lower settings cool the image. 6500 K is neutral.',
    visible: owner => owner.colorPipeline.get() === 'Linear HDR',
  }, cameraTarget),
  tint: inspectorField(camera, 'tint', {
    label: 'Tint',
    tooltip: 'Shift toward green at −100 or magenta at +100. Zero is neutral.',
    visible: owner => owner.colorPipeline.get() === 'Linear HDR',
  }, cameraTarget),
  toneMapping: inspectorField(camera, 'toneMapping', {
    label: 'Tone Mapping',
    tooltip: 'Reinhard Shoulder compresses bright highlights after exposure while preserving darker colors.',
    visible: owner => owner.colorPipeline.get() === 'Linear HDR',
  }, cameraTarget),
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
  const { scene } = node;
  const isolated = scene.rootStack.length !== 1;
  const selected = !isolated && scene.defaultCameraNode === node;
  return <div>
    <div className={styles.cameraSelection}>
      {selected && <strong>Scene Default Camera</strong>}
      <button type="button" disabled={isolated || scene.sceneHistoryPending}
        title={isolated ? 'Return to the scene to choose a default camera.'
          : 'Changes the saved scene default. The editor view stays where it is.'}
        onClick={() => void scene.setDefaultCamera(selected ? null : node)}>
        {selected ? 'Clear Default Camera' : 'Make Active Camera'}
      </button>
      {isolated && <small>Return to the scene to choose a default camera.</small>}
    </div>
    <CameraAlignment node={node} />
    <EnumField {...row} spec={cameraFields.projection} />
    <NumberField {...row} spec={cameraFields.fieldOfView} />
    <NumberField {...row} spec={cameraFields.orthographicSize} />
    <NumberField {...row} spec={cameraFields.nearClip} />
    <NumberField {...row} spec={cameraFields.farClip} />
    <EnumField {...row} spec={cameraFields.colorPipeline} />
    <EnumField {...row} spec={cameraFields.exposureMode} />
    <NumberField {...row} spec={cameraFields.exposureEV} />
    <NumberField {...row} spec={cameraFields.whiteBalanceK} />
    <NumberField {...row} spec={cameraFields.tint} />
    <EnumField {...row} spec={cameraFields.toneMapping} />
    {!validClipRange(settings)
      ? <small role="alert">Conflicting clip planes. Rendering from {clips.nearClip} to {clips.farClip}.</small>
      : settings.nearClip <= 0 && <small role="status">Set Near Clip above zero to use Perspective.</small>}
  </div>;
});
