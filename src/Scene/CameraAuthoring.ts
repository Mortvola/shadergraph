import React from 'react';
import type Playback from '../Animation/Playback';
import type Renderer from '../Renderer/Renderer';
import type { ViewMode } from '../Renderer/Renderer';
import type { TransformPropsInterface } from '../Renderer/Types';
import type SceneNode from './Types/SceneNode';

type Viewport = {
  renderer: Renderer; mode: ViewMode; playback?: Playback;
};

export const AlignmentViewport = React.createContext<Viewport | undefined>(undefined);

export function placementName(node: SceneNode) {
  const path = [];
  for (let current: SceneNode | undefined = node; current; current = current.parent) {
    const name = current.sceneObject.name.get() || 'Object';
    path.push(current.modifierNode ? name + ' #' + current.modifierNode.id : name);
    if (current === node.scene.root) break;
  }
  return path.reverse().join(' / ');
}

export function editableCamera(node: SceneNode) {
  return !!node.sceneObject.components.Transform && ((node.sceneObject.isTopLevel && !node.modifierNode)
    || !!node.getTopLevelModifierNode()?.modifierNode);
}

export function cameraWriteRestriction(
  viewport: Viewport, preview: boolean, parent?: SceneNode, mode: 'scene' | 'camera' = 'scene',
) {
  if (viewport.mode !== mode) return mode === 'scene'
    ? 'Switch to Scene View to edit cameras.' : 'Switch to Camera View to pilot a camera.';
  if (preview || viewport.playback?.active || viewport.playback?.solo) {
    return 'Stop playback, preview or recording to edit the camera.';
  }
  if (parent?.scene.sceneHistoryPending) return 'Wait for the current scene edit to finish.';
  for (let current = parent; current; current = current.parent) {
    const transform = current.sceneObject.components.Transform as TransformPropsInterface | undefined;
    if (transform?.scale.get().includes(0)) return 'A parent has zero scale. Restore its scale to position the camera.';
  }
  if (parent && !parent.renderNode.invertible) return 'The parent transform is not invertible.';
}
