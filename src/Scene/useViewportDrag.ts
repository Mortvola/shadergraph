import React from 'react';
import { mat4, vec4, type Mat4, type Vec4 } from 'wgpu-matrix';
import { ComponentType, type TransformPropsInterface } from '../Renderer/Types';
import type { PositionPreview } from '../Animation/AnimationPlayer';
import type SceneNode from './Types/SceneNode';
import type { SceneInterface } from './Types/Types';

type Position = [number, number, number];
type Drag = {
  target: HTMLElement;
  pointerId: number;
  node: SceneNode;
  x: number;
  y: number;
  width: number;
  height: number;
  start: Position;
  clip: Vec4;
  clipToLocal: Mat4;
  localAnchor: Vec4;
  moved: boolean;
  threshold: number;
  preview?: ReturnType<PositionPreview['beginDrag']>;
};

export default function useViewportDrag(scene: SceneInterface | undefined, enabled = true) {
  const drag = React.useRef<Drag>();

  React.useLayoutEffect(() => () => {
    const current = drag.current;
    drag.current = undefined;
    if (current?.target.hasPointerCapture(current.pointerId)) current.target.releasePointerCapture(current.pointerId);
    if (current?.preview) current.preview.finish(true);
    else if (current) {
      scene?.finishTransformPosition(current.node, current.start);
    }
  }, [scene, enabled]);

  const startDrag = React.useCallback((
    event: React.PointerEvent,
    target: HTMLElement,
    node: SceneNode,
    viewProjection: Mat4,
    worldAnchor: Vec4,
    threshold = 0,
  ) => {
    if (!scene || !enabled || event.button !== 0 || drag.current || scene.sceneHistoryPending) {
      return;
    }

    const transform = node.sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
    const { width, height } = target.getBoundingClientRect();
    if (!transform || !width || !height) {
      return;
    }

    const parent = node.renderNode.parentNode;
    if (parent && !parent.invertible) return;
    const localToClip = parent ? mat4.multiply(viewProjection, parent.transform) : viewProjection;
    const clipToLocal = mat4.inverse(localToClip);
    const clip = vec4.transformMat4(worldAnchor, viewProjection);
    const localAnchor = vec4.transformMat4(clip, clipToLocal);
    if (!localAnchor.every(Number.isFinite) || !localAnchor[3]) {
      return;
    }

    const [x, y, z] = node.positionPreview?.position ?? transform.translate.get();
    const preview = node.positionPreview?.beginDrag();
    if (!preview) scene.finishPropertyEdits();
    drag.current = {
      target,
      preview,
      pointerId: event.pointerId,
      node,
      x: event.clientX,
      y: event.clientY,
      width,
      height,
      start: [x, y, z],
      clip,
      clipToLocal,
      localAnchor: vec4.divScalar(localAnchor, localAnchor[3]),
      moved: false,
      threshold,
    };
    target.setPointerCapture(event.pointerId);
    event.stopPropagation();
  }, [scene, enabled]);

  function moveDrag(event: React.PointerEvent) {
    const current = drag.current;
    if (!scene || current?.pointerId !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.moved && Math.hypot(dx, dy) < current.threshold) {
      return;
    }
    current.moved = true;
    const update = (position: Position) => {
      if (current.preview) current.preview.move(position);
      else scene.setTransformPosition(current.node, position);
    };
    if (!dx && !dy) {
      update(current.start);
      return;
    }

    // Keep the grabbed point at its starting depth and convert the displacement to parent space.
    const [x, y, z, w] = current.clip;
    const clip = vec4.create(x + 2 * dx / current.width * w, y - 2 * dy / current.height * w, z, w);
    const [localX, localY, localZ, localW] = vec4.transformMat4(clip, current.clipToLocal);
    const [startX, startY, startZ] = current.start;
    const [anchorX, anchorY, anchorZ] = current.localAnchor;
    update([
      startX + localX / localW - anchorX,
      startY + localY / localW - anchorY,
      startZ + localZ / localW - anchorZ,
    ]);
  }

  function finishDrag(event: React.PointerEvent, cancelled: boolean) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) {
      return;
    }
    if (!cancelled) {
      moveDrag(event);
    }
    drag.current = undefined;
    if (current.preview) current.preview.finish(cancelled);
    else scene?.finishTransformPosition(current.node, cancelled ? current.start : undefined);
    event.stopPropagation();
  }

  return {
    startDrag,
    isDragging: React.useCallback(() => drag.current !== undefined, []),
    pointerHandlers: {
      onPointerMove: moveDrag,
      onPointerUp: (event: React.PointerEvent) => finishDrag(event, false),
      onPointerCancel: (event: React.PointerEvent) => finishDrag(event, true),
      onLostPointerCapture: (event: React.PointerEvent) => finishDrag(event, true),
    },
  };
}
