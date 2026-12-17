import React from 'react';
import type Renderer from './Renderer/Renderer';
import type { SceneInterface } from './Scene/Types/Types';
import styles from './MainView.module.scss';
import Canvas3d from './Canvas3d';
import { viewportPoint } from './Renderer/Viewport';
import SceneOverlay from './Scene/SceneOverlay';
import useViewportDrag from './Scene/useViewportDrag';
import { vec4 } from 'wgpu-matrix';
import type { SubmittedView } from './Renderer/RenderView';

export default function SceneViewport({ renderer, scene, renderScale, outputAspect, locked, children }: {
  renderer: Renderer; scene?: SceneInterface; renderScale: number; outputAspect?: number;
  locked: boolean; children?: React.ReactNode;
}) {
  const submitted = React.useRef<SubmittedView>();
  const meshDrag = useViewportDrag(scene, !locked);

  React.useLayoutEffect(() => {
    submitted.current = undefined;
    if (scene) {
      return renderer.addFrameListener((view) => { submitted.current = view; });
    }
  }, [renderer, scene]);

  const handleViewportPointerDown: React.PointerEventHandler<HTMLCanvasElement> = (event) => {
    if (!scene?.root || !submitted.current?.valid || event.button !== 0 || meshDrag.isDragging()) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = viewportPoint(bounds, event.clientX, event.clientY);
    if (!point) return;
    const { x, y } = point;
    const inverse = submitted.current.inverseViewProjection;
    const near = vec4.transformMat4(vec4.create(x, y, 0, 1), inverse);
    const far = vec4.transformMat4(vec4.create(x, y, 1, 1), inverse);
    if (!near[3] || !far[3]) {
      return;
    }
    const origin = vec4.divScalar(near, near[3]);
    const ray = vec4.subtract(vec4.divScalar(far, far[3]), origin);
    const hit = scene.root.renderNode.modelHitTest(origin, ray);
    if (hit && hit.t <= 1) {
      const pending = [scene.root];
      for (let node = pending.pop(); node; node = pending.pop()) {
        if (node.renderNode === hit.node) {
          scene.setSelected(node);
          if (!locked) {
            meshDrag.startDrag(event, event.currentTarget, node, submitted.current.viewProjection, hit.point, 3);
          }
          return;
        }
        pending.push(...node.children);
      }
    }
    scene.setSelected(null);
  };

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (event) => {
    if (locked || meshDrag.isDragging()) {
      event.stopPropagation();
      return;
    }
    if (event.ctrlKey) {
      renderer.camera.changeOffset(event.deltaY * 0.01);
    }
    else {
      renderer.camera.changeRotation(event.deltaX * 0.2, event.deltaY * 0.2)
    }

    event.stopPropagation();
  }

  return <Canvas3d renderer={renderer} renderScale={renderScale} outputAspect={outputAspect}
    className={locked ? styles.cameraFrame : undefined} onWheel={handleWheel}
    pointerHandlers={{ ...meshDrag.pointerHandlers, onPointerDown: handleViewportPointerDown }}>
    {scene && !locked && <SceneOverlay key={scene.id} renderer={renderer} scene={scene} />}
    {children}
  </Canvas3d>;
}
