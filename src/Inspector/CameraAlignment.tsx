import React from 'react';
import { observer } from 'mobx-react-lite';
import { AnimationPreviewActive } from '../AnimationEditor/AnimationDock';
import type Playback from '../Animation/Playback';
import { CameraPoseConversion } from '../Renderer/CameraPoseConversion';
import { RenderView } from '../Renderer/RenderView';
import type Renderer from '../Renderer/Renderer';
import type { ViewMode } from '../Renderer/Renderer';
import type { TransformPropsInterface } from '../Renderer/Types';
import type SceneNode from '../Scene/Types/SceneNode';
import styles from './Inspector.module.scss';

export const AlignmentViewport = React.createContext<{
  renderer: Renderer; mode: ViewMode; playback?: Playback;
} | undefined>(undefined);

const alignCamera = 'Align Camera to View';

function placementName(node: SceneNode) {
  const path = [];
  for (let current: SceneNode | undefined = node; current; current = current.parent) {
    const name = current.sceneObject.name.get() || 'Object';
    path.push(current.modifierNode ? name + ' #' + current.modifierNode.id : name);
    if (current === node.scene.root) break;
  }
  return path.reverse().join(' / ');
}

function writeRestriction(node: SceneNode) {
  if (!node.sceneObject.components.Transform || ((!node.sceneObject.isTopLevel || node.modifierNode)
    && !node.getTopLevelModifierNode()?.modifierNode)) return 'This camera placement is read-only.';
  for (let parent = node.parent; parent; parent = parent.parent) {
    // Track authored scale changes even when the parent is outside the Inspector.
    const transform = parent.sceneObject.components.Transform as TransformPropsInterface | undefined;
    if (transform?.scale.get().includes(0)) return 'A parent has zero scale. Restore its scale to align this camera.';
  }
  const parent = node.renderNode.parentNode;
  if (parent && !parent.invertible) return 'The parent transform is not invertible.';
}

export default observer(function CameraAlignment({ node }: { node: SceneNode }) {
  const viewport = React.useContext(AlignmentViewport);
  const preview = React.useContext(AnimationPreviewActive);
  const [error, setError] = React.useState<string>();
  React.useEffect(() => setError(undefined), [node]);
  if (!viewport) return null;
  const { renderer, mode, playback } = viewport;
  const { scene } = node;
  const targetName = placementName(node);
  const unavailable = mode !== 'scene' ? 'Switch to Scene View to align cameras.'
    : !node.cameraRuntime || scene.selectedNode !== node || !scene.isOpenPlacement(node)
      ? 'Select an available camera in this hierarchy.' : undefined;
  const blocked = unavailable || (preview || playback?.active || playback?.solo
    ? 'Stop playback, preview or recording to edit the camera.'
    : scene.sceneHistoryPending ? 'Wait for the current scene edit to finish.' : writeRestriction(node));

  async function align(destination: 'camera' | 'view') {
    const camera = node.cameraRuntime;
    if (!camera || renderer.viewMode !== 'scene' || scene.selectedNode !== node || !scene.isOpenPlacement(node)) return;
    setError(undefined);
    try {
      if (destination === 'camera') {
        if (blocked || playback?.active || playback?.solo) return;
        renderer.camera.stopMovement();
        renderer.camera.updatePose();
        const target = node.renderNode;
        const pose = new CameraPoseConversion().toLocal(renderer.camera, target.parentNode, target);
        await scene.commitTransform(node, pose, alignCamera);
      } else {
        const source = new RenderView();
        camera.evaluateView(source);
        renderer.matchEditorView(source);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not align the camera.');
    }
  }

  return <div className={styles.cameraSelection}>
    <button type="button" disabled={!!blocked} onClick={() => void align('camera')}
      title={blocked ?? 'Move and rotate ' + targetName + ' to the editor view. Keep its lens and scale.'}>
      {alignCamera}
    </button>
    <button type="button" disabled={!!unavailable} onClick={() => void align('view')}
      title={unavailable ?? 'Match the pose and lens of ' + targetName + '. Leave the scene unchanged.'}>
      Align View to Camera
    </button>
    {error && <small role="alert">{error}</small>}
  </div>;
});
