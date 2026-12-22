import React from 'react';
import { observer } from 'mobx-react-lite';
import type Renderer from '../Renderer/Renderer';
import type { ViewMode } from '../Renderer/Renderer';
import Playback from '../Animation/Playback';
import type ClipLibrary from '../AnimationEditor/ClipLibrary';
import { cameraStatus, type TrackedReference } from './ReferenceRemapper';
import { descendants, referenceFor, referenceKey, referenceLabels } from './SceneObjectReference';
import type SceneNode from './Types/SceneNode';
import { useCameraReference } from './CameraReference';
import OutputComparison from './OutputComparison';
import useCameraPilot from './useCameraPilot';
import styles from '../MainView.module.scss';

const switchOnPlayKey = 'switchToOutputViewOnPlay';
const legacySwitchOnPlayKey = 'switchToGameViewOnPlay';

type Choice = { root: SceneNode; binding?: TrackedReference; mode: ViewMode };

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

const OutputCameraMessage = observer(function OutputCameraMessage({ playback }: { playback: Playback }) {
  const status = playback.outputCameraStatus;
  if (status === 'resolved') return null;
  const source = playback.active ? 'Playback camera' : 'Default camera';
  let help = 'Select a camera in the hierarchy and choose Make Active Camera in the Inspector.';
  if (playback.active) help = 'Stop playback to return to the scene default.';
  else if (playback.root.scene.rootStack.length > 1) help = 'Return to the scene to use its default camera.';
  else if (status === 'inactive') help = 'Enable the camera and its parents or choose another default camera.';
  return <div className={styles.cameraMessage} role="status">
    <div><strong>{source} · {referenceLabels[status]}</strong><br />{help}</div>
  </div>;
});

// Called by the observing viewport owner. Selection changes never retarget an existing preview.
export function useCameraPreview(renderer: Renderer, root?: SceneNode, clips?: ClipLibrary, scale = 1) {
  const playback = React.useMemo(() => root && clips ? new Playback(root, clips) : undefined, [root, clips]);
  React.useLayoutEffect(() => {
    renderer.playback = playback;
    return () => {
      // Scene removal may already have stopped and detached this session.
      if (renderer.playback === playback) {
        playback?.stop();
        renderer.playback = undefined;
      }
    };
  }, [renderer, playback]);

  const [choice, setChoice] = React.useState<Choice>();
  const current = choice?.root === root ? choice : undefined;
  const [switchOnPlay, setSwitchOnPlay] = React.useState(
    () => (localStorage.getItem(switchOnPlayKey) ?? localStorage.getItem(legacySwitchOnPlayKey)) === 'true',
  );
  React.useEffect(() => {
    const legacy = localStorage.getItem(legacySwitchOnPlayKey);
    if (legacy === null) return;
    if (localStorage.getItem(switchOnPlayKey) === null) localStorage.setItem(switchOnPlayKey, legacy);
    localStorage.removeItem(legacySwitchOnPlayKey);
  }, []);

  // Keep the user's choice and its tracked placement intact under the temporary Output View.
  const [session, setSession] = React.useState<{ playback: Playback; automatic: boolean }>();
  const active = playback?.active ? playback : undefined;
  const mode = session?.automatic && session.playback === active ? 'output' : current?.mode ?? 'scene';
  React.useLayoutEffect(() => {
    if (session && session.playback !== active) setSession(undefined);
  }, [active, session]);

  function onScenePlay() {
    if (playback && session?.playback !== playback) setSession({ playback, automatic: switchOnPlay });
  }

  const playPreference = <div className="dropdown-item">
    <label>
      <input type="checkbox" checked={switchOnPlay} onChange={event => {
        const enabled = event.currentTarget.checked;
        setSwitchOnPlay(enabled);
        if (active) setSession({ playback: active, automatic: enabled });
        localStorage.setItem(switchOnPlayKey, String(enabled));
      }} />{' '}
      Switch to Output View on Play
    </label>
  </div>;

  const binding = current?.binding;
  const status = mode === 'camera' ? cameraStatus(binding) : 'unassigned';
  const node = mode === 'camera' ? binding?.current.node : undefined;
  const camera = status === 'resolved' ? node?.cameraRuntime : undefined;

  React.useLayoutEffect(() => {
    if (choice && choice.root !== root) setChoice(undefined);
  }, [root, choice]);
  React.useLayoutEffect(() => () => binding?.dispose(), [binding]);
  React.useLayoutEffect(() => {
    renderer.previewCamera = camera;
    renderer.viewMode = mode;
  }, [renderer, mode, camera]);
  React.useLayoutEffect(() => () => {
    renderer.viewMode = 'scene';
    renderer.previewCamera = undefined;
  }, [renderer]);

  const choose = React.useCallback((target: SceneNode) => {
    if (!root) return;
    const address = referenceFor(root, target);
    if (!address) return;
    root.scene.cancelCameraPilot?.();
    const next = root.scene.references.track([root], address);
    setChoice({ root, mode: 'camera', binding: next });
  }, [root]);

  const { pilot, pilotControls, onPreviewChange } = useCameraPilot(renderer, camera ? node : undefined, playback);
  const output = mode === 'output' && playback?.outputCameraStatus === 'resolved'
    ? playback.active ? playback.activeCamera : root?.scene.defaultCameraNode
    : undefined;
  const reference = useCameraReference(root, camera ? node : output);
  const controls = root && <div className={styles.viewControls}>
    <select aria-label="Viewport mode" value={mode} onChange={event => {
      const next = event.currentTarget.value as ViewMode;
      if (next !== mode) root.scene.cancelCameraPilot?.();
      if (session?.automatic) setSession({ ...session, automatic: false });
      const selected = root.scene.selectedNode;
      if (next === 'camera' && !binding && selected?.cameraRuntime?.active) choose(selected);
      else setChoice({ root, binding, mode: next });
    }}>
      <option value="scene">Scene</option>
      <option value="camera">Camera</option>
      {playback && <option value="output">Output</option>}
    </select>
    {mode === 'camera' && <>
      <CameraPicker root={root} selected={node} choose={choose} />
      {pilotControls}
    </>}
    {reference?.controls}
    <OutputComparison root={root} renderer={renderer} output={mode === 'output' && !!playback} scale={scale} />
  </div>;
  const message = mode === 'output' && playback
    ? <OutputCameraMessage playback={playback} />
    : mode === 'camera' && !camera && <div className={styles.cameraMessage} role="status">
      {status === 'unassigned' ? 'Choose a camera to preview' : 'Preview camera · ' + referenceLabels[status]}
    </div>;
  return { controls, mode, message, overlay: reference?.overlay,
    playPreference, onScenePlay, playback, pilot, onPreviewChange };
}
