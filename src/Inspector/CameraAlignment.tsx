import React from 'react';
import { observer } from 'mobx-react-lite';
import { AnimationPreviewActive } from '../AnimationEditor/AnimationDock';
import { CameraPoseConversion } from '../Renderer/CameraPoseConversion';
import { RenderView } from '../Renderer/RenderView';
import { AlignmentViewport, cameraWriteRestriction, placementName } from '../Scene/CameraAuthoring';
import type SceneNode from '../Scene/Types/SceneNode';
import styles from './Inspector.module.scss';

const alignCamera = 'Align Camera to View';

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
  const editable = node.sceneObject.components.Transform && ((node.sceneObject.isTopLevel && !node.modifierNode)
    || node.getTopLevelModifierNode()?.modifierNode);
  const blocked = unavailable || cameraWriteRestriction(viewport, preview, node.parent)
    || (scene.sceneHistoryPending ? 'Wait for the current scene edit to finish.'
      : !editable ? 'This camera placement is read-only.' : undefined);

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
