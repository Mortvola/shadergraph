import React from 'react';
import { observer } from 'mobx-react-lite';
import type Renderer from '../Renderer/Renderer';
import { cameraStatus, type TrackedReference } from './ReferenceRemapper';
import { descendants, referenceFor, referenceKey, referenceLabels } from './SceneObjectReference';
import type SceneNode from './Types/SceneNode';
import styles from '../MainView.module.scss';

type Choice = { root: SceneNode; binding?: TrackedReference; locked: boolean };

const CameraPicker = observer(function CameraPicker({ root, selected, choose }: {
  root: SceneNode; selected?: SceneNode; choose: (node: SceneNode) => void;
}) {
  const cameras = descendants(root).filter(({ node }) => node.sceneObject.components.Camera);
  const labels = new Map<string, number>();
  for (const { label } of cameras) labels.set(label, (labels.get(label) ?? 0) + 1);
  const current = cameras.find(entry => entry.node === selected);
  return <select aria-label="Preview camera" value={current ? referenceKey(current.address) : ''}
    title={current?.label} onChange={event => {
      const entry = cameras.find(item => referenceKey(item.address) === event.currentTarget.value);
      if (entry) choose(entry.node);
    }}>
    <option value="" disabled>{cameras.length ? 'Choose a camera' : 'No cameras'}</option>
    {cameras.map(({ node, label, address }) => {
      const key = referenceKey(address);
      const suffix = labels.get(label) === 1 ? '' : ' · #' + [...address.instancePath, address.nodeId].join('/');
      return <option key={key} value={key}>{label}{suffix}{node.active ? '' : ' (inactive)'}</option>;
    })}
  </select>;
});

// Called by the observing viewport owner. Selection changes never retarget an existing preview.
export function useCameraPreview(renderer: Renderer, root?: SceneNode) {
  const [choice, setChoice] = React.useState<Choice>();
  const current = choice?.root === root ? choice : undefined;
  const locked = !!current?.locked;
  const binding = current?.binding;
  const status = locked ? cameraStatus(binding) : 'unassigned';
  const node = locked ? binding?.current.node : undefined;
  const camera = status === 'resolved' ? node?.cameraRuntime : undefined;

  React.useLayoutEffect(() => {
    if (choice && choice.root !== root) setChoice(undefined);
  }, [root, choice]);
  React.useLayoutEffect(() => () => binding?.dispose(), [binding]);
  React.useLayoutEffect(() => {
    renderer.previewCamera = camera;
    renderer.viewMode = locked ? 'camera' : 'scene';
  }, [renderer, locked, camera]);
  React.useLayoutEffect(() => () => {
    renderer.viewMode = 'scene';
    renderer.previewCamera = undefined;
  }, [renderer]);

  const choose = React.useCallback((target: SceneNode) => {
    if (!root) return;
    const address = referenceFor(root, target);
    if (!address) return;
    const next = root.scene.references.track([root], address);
    setChoice({ root, locked: true, binding: next });
  }, [root]);

  const controls = root && <div className={styles.viewControls}>
    <select aria-label="Viewport mode" value={locked ? 'camera' : 'scene'} onChange={event => {
      const enter = event.currentTarget.value === 'camera';
      const selected = root.scene.selectedNode;
      if (enter && !current && selected?.cameraRuntime?.active) choose(selected);
      else setChoice({ root, binding, locked: enter });
    }}>
      <option value="scene">Scene</option>
      <option value="camera">Camera</option>
    </select>
    {locked && <CameraPicker root={root} selected={node} choose={choose} />}
  </div>;
  const message = locked && !camera && <div className={styles.cameraMessage} role="status">
    {status === 'unassigned' ? 'Choose a camera to preview' : 'Preview camera · ' + referenceLabels[status]}
  </div>;
  return { controls, locked, message };
}
