import React from 'react';
import { observer } from 'mobx-react-lite';
import type Renderer from './Renderer/Renderer';
import type { ViewMode } from './Renderer/Renderer';
import type { SceneInterface } from './Scene/Types/Types';
import styles from './MainView.module.scss';
import Canvas3d from './Canvas3d';
import { viewportPoint } from './Renderer/Viewport';
import SceneOverlay from './Scene/SceneOverlay';
import useViewportDrag from './Scene/useViewportDrag';
import { vec4 } from 'wgpu-matrix';
import type { SubmittedView } from './Renderer/RenderView';

type CameraNavigation = Pick<Renderer['camera'], 'changeOffset' | 'changeRotation'>;

export default observer(function SceneViewport({
  renderer, scene, renderScale, outputAspect, mode, children, pilot,
}: {
  renderer: Renderer; scene?: SceneInterface; renderScale: number; outputAspect?: number;
  pilot?: CameraNavigation & {
    pointerHandlers: React.ComponentProps<typeof Canvas3d>['pointerHandlers'];
  };
  mode: ViewMode; children?: React.ReactNode;
}) {
  const root = scene?.root;
  const submitted = React.useRef<SubmittedView>();
  const interactive = mode !== 'output';
  const meshDrag = useViewportDrag(scene, mode === 'scene');

  React.useLayoutEffect(() => {
    submitted.current = undefined;
    if (root && interactive) {
      return renderer.addFrameListener((view) => { submitted.current = view; });
    }
  }, [renderer, root, interactive]);

  const handleViewportPointerDown: React.PointerEventHandler<HTMLCanvasElement> = (event) => {
    if (!root || scene?.root !== root || !submitted.current?.valid
      || event.button !== 0 || meshDrag.isDragging()) return;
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
    const hit = root.renderNode.modelHitTest(origin, ray);
    if (hit && hit.t <= 1) {
      const pending = [root];
      for (let node = pending.pop(); node; node = pending.pop()) {
        if (node.renderNode === hit.node) {
          scene.setSelected(node);
          if (mode === 'scene') {
            meshDrag.startDrag(event, event.currentTarget, node, submitted.current.viewProjection, hit.point, 3);
          }
          return;
        }
        pending.push(...node.children);
      }
    }
    scene.setSelected(null);
  };

  function navigate(event: WheelEvent | React.WheelEvent, camera?: CameraNavigation) {
    event.stopPropagation();
    if (!camera) return;
    if (event.ctrlKey) camera.changeOffset(event.deltaY * 0.01);
    else camera.changeRotation(event.deltaX * 0.2, event.deltaY * 0.2);
  }

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (event) => {
    navigate(event, mode === 'scene' && !meshDrag.isDragging() ? renderer.camera : undefined);
  };

  const pilotWheel = pilot && ((event: WheelEvent) => {
    event.preventDefault();
    navigate(event, pilot);
  });

  return <Canvas3d renderer={renderer} renderScale={renderScale} outputAspect={outputAspect}
    className={pilot ? styles.pilotFrame : mode === 'camera' ? styles.cameraFrame : undefined} onWheel={handleWheel}
    onCanvasWheel={pilotWheel}
    pointerHandlers={pilot?.pointerHandlers ?? (interactive
      ? { ...meshDrag.pointerHandlers, onPointerDown: handleViewportPointerDown } : undefined)}>
    {scene && mode === 'scene' && <SceneOverlay key={scene.id} renderer={renderer} scene={scene} />}
    {children}
  </Canvas3d>;
});
