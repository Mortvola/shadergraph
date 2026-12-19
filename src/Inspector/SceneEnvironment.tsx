import React from 'react';
import { observer } from 'mobx-react-lite';
import { X } from 'lucide-react';
import { useStores } from '../State/store';
import { ProjectItemType, type ProjectItemLike } from '../Project/Types/types';
import type { SceneInterface } from '../Scene/Types/Types';
import { sceneEnvironmentProperties, type EnvironmentNumericField } from '../Properties/SceneEnvironment';
import NumberInput from './NumberInput';
import styles from './Inspector.module.scss';

const labels: Record<EnvironmentNumericField, string> = {
  intensity: 'Lighting Intensity',
  rotation: 'Rotation (°)',
  backgroundIntensity: 'Background Intensity',
};
const backgroundMode = sceneEnvironmentProperties.fields.backgroundMode.codec;

const EnvironmentNumber = observer(function EnvironmentNumber({ scene, field, disabled }: {
  scene: SceneInterface;
  field: EnvironmentNumericField;
  disabled: boolean;
}) {
  const id = React.useId();
  const rotation = field === 'rotation';
  const scale = rotation ? 180 / Math.PI : 1;
  const value = scene.environmentPreview[field] * scale;
  const drag = React.useRef<{ pointer: number; x: number; initial: number }>();
  const [invalid, setInvalid] = React.useState(false);
  const cancel = () => {
    drag.current = undefined;
    setInvalid(false);
    scene.finishEnvironmentEdit(field, true);
  };
  React.useLayoutEffect(() => () => scene.finishEnvironmentEdit(field, !!drag.current), [scene, field]);

  return <>
    <label htmlFor={id} className={disabled ? undefined : styles.scrub}
      title="Drag horizontally to adjust"
      onPointerDown={event => {
        if (disabled || event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, initial: value };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        const delta = event.clientX - start.x;
        const next = rotation ? start.initial + delta : Math.max(0, start.initial + delta / 100);
        scene.previewEnvironment(field, next / scale);
      }}
      onPointerUp={event => {
        if (drag.current?.pointer !== event.pointerId) return;
        drag.current = undefined;
        scene.finishEnvironmentEdit(field);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={() => { if (drag.current) cancel(); }}>
      {labels[field]}
    </label>
    <NumberInput id={id} key={String(scene.sceneHistoryPending)} disabled={disabled}
      value={Number(value.toFixed(6))} ariaInvalid={invalid}
      onInvalidInput={() => {
        scene.finishEnvironmentEdit(field, true);
        setInvalid(true);
      }}
      onChange={next => {
        const authored = next / scale;
        setInvalid(!sceneEnvironmentProperties.fields[field].codec.accepts(authored));
        scene.previewEnvironment(field, authored);
      }}
      onEditCancel={cancel}
      onEditEnd={() => {
        setInvalid(false);
        scene.finishEnvironmentEdit(field);
      }} />
    {invalid && <small role="alert">{rotation ? 'Enter an angle.' : 'Enter a nonnegative intensity.'}</small>}
  </>;
});

function assetPath(item: ProjectItemLike) {
  let name = item.name;
  for (let folder = item.parent; folder?.parent; folder = folder.parent) name = folder.name + ' / ' + name;
  return name;
}

// Keep project traversal independent of numeric previews.
const EnvironmentAsset = observer(function EnvironmentAsset({ scene, disabled, assetId }: {
  scene: SceneInterface;
  disabled: boolean;
  assetId: number | null;
}) {
  const { project } = useStores();
  const id = React.useId();
  const assets = project.getAllItemsOfType(ProjectItemType.Environment);
  const missing = assetId !== null && !assets.some(item => item.itemId === assetId);
  return <>
    <label htmlFor={id}>HDR asset</label>
    <div>
      <select id={id} disabled={disabled} value={assetId ?? ''}
        onChange={event => scene.setEnvironmentAsset(event.target.value ? Number(event.target.value) : null)}>
        <option value="">None</option>
        {missing && <option disabled value={assetId}>Missing environment #{assetId}</option>}
        {assets.map(item => <option key={item.id} value={item.itemId!}>{assetPath(item)}</option>)}
      </select>
      <button type="button" aria-label="Clear environment" title="Clear environment"
        disabled={disabled || assetId === null} onClick={() => scene.setEnvironmentAsset(null)}>
        <X size={14} />
      </button>
    </div>
    {missing && <small role="alert">Environment #{assetId} is unavailable. Select another asset or clear it.</small>}
  </>;
});

function backgroundNotice(scene: SceneInterface) {
  if (scene.environmentPreview.assetId === null) {
    return 'The default background is used until you assign an HDR asset.';
  }
  switch (scene.environmentRuntime?.status) {
    case 'waiting':
    case 'loading':
      return 'The default background is used while the HDR asset loads.';
    case 'error':
      return 'The default background is used because the HDR asset is unavailable.';
  }
}

export default observer(function SceneEnvironment({ scene }: { scene: SceneInterface }) {
  const { scene: active } = useStores();
  const id = React.useId();
  const { assetId, backgroundMode: mode } = scene.environmentPreview;
  const notice = mode === 'Environment' && scene === active && backgroundNotice(scene);
  const restriction = scene !== active ? 'Double-click this scene in the Project panel to edit its environment.'
    : scene.rootStack.length !== 1 ? 'Return to the scene to edit its environment.' : undefined;
  const disabled = !!restriction || scene.sceneHistoryPending;
  return <section aria-label="Scene environment" className={styles.environment}>
    <strong>{scene.name}</strong>
    <h4 className={styles.title}>Environment</h4>
    {restriction && <p>{restriction}</p>}
    <div className={styles.environmentFields}>
      <EnvironmentAsset scene={scene} disabled={disabled} assetId={assetId} />
      <EnvironmentNumber scene={scene} field="intensity" disabled={disabled} />
      <EnvironmentNumber scene={scene} field="rotation" disabled={disabled} />
      <label htmlFor={id}>Background</label>
      <select id={id} disabled={disabled} value={mode}
        onChange={event => scene.setEnvironmentBackgroundMode(backgroundMode.decode(event.target.value))}>
        {backgroundMode.options.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
      {mode === 'Environment' && <EnvironmentNumber scene={scene} field="backgroundIntensity" disabled={disabled} />}
      {notice && <small role="status">{notice}</small>}
    </div>
  </section>;
});
