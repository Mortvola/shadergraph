import React from 'react';
import { observer } from 'mobx-react-lite';
import type Renderer from './Renderer/Renderer';
import type { ViewMode } from './Renderer/Renderer';
import type { SceneInterface } from './Scene/Types/Types';
import styles from './MainView.module.scss';
import Canvas3d from './Canvas3d';
import { panScale, viewportPoint, wheelIdleMs } from './Renderer/Viewport';
import { projectPoint } from './Scene/guideProjection';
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
    pan(dx: number, dy: number, height: number): void;
    pointerHandlers: React.ComponentProps<typeof Canvas3d>['pointerHandlers'];
  };
  mode: ViewMode; children?: React.ReactNode;
}) {
  const root = scene?.root;
  const submitted = React.useRef<SubmittedView>();
  const meshDrag = useViewportDrag(scene, mode === 'scene');

  const panUntil = React.useRef(0);
  const lastPilotWheel = React.useRef(0);
  const ignoreWheelUntil = React.useRef(0);
  const marker = React.useRef<HTMLDivElement>(null);
  const hideMarker = React.useRef<number>();

  function showOrbitPoint() {
    if (!marker.current) return;
    window.clearTimeout(hideMarker.current);
    hideMarker.current = window.setTimeout(() => {
      hideMarker.current = undefined;
      if (marker.current) marker.current.style.opacity = '0';
    }, 750);
  }

  React.useLayoutEffect(() => {
    submitted.current = undefined;
    if (!root || mode === 'output') return;
    const clip = vec4.create();
    const screen = { x: 0, y: 0 };
    const remove = renderer.addFrameListener(view => {
      submitted.current = view;
      const element = marker.current;
      if (hideMarker.current === undefined || !element) return;
      const pivot = renderer.camera.finalTranslate;
      vec4.set(pivot[0], pivot[1], pivot[2], 1, clip);
      const point = projectPoint(vec4.transformMat4(clip, view.viewProjection, clip), 1, screen);
      if (point) {
        element.style.left = point.x + '%';
        element.style.top = point.y + '%';
      }
      element.style.opacity = point ? '1' : '0';
    });
    return () => {
      remove();
      window.clearTimeout(hideMarker.current);
      hideMarker.current = undefined;
    };
  }, [renderer, root, mode]);

  const handleViewportPointerDown: React.PointerEventHandler<HTMLCanvasElement> = (event) => {
    if (!root || scene?.root !== root || !submitted.current?.valid
      || event.button !== 0 || meshDrag.isDragging()) return;
    const focus = mode === 'scene' && event.metaKey;
    if (focus) event.preventDefault();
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
    if (focus) {
      if (hit && hit.t >= 0 && hit.t <= 1 && !scene.cancelViewportDrag
        && renderer.camera.focusPoint(hit.point, renderer.view.lens.mode === 'Orthographic')) {
        panUntil.current = 0;
        showOrbitPoint();
      }
      return;
    }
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

  React.useLayoutEffect(() => {
    panUntil.current = 0;
    if (!pilot && lastPilotWheel.current) {
      // A cancelled trackpad burst can outlive the pilot and reach a new target.
      ignoreWheelUntil.current = lastPilotWheel.current + wheelIdleMs;
      lastPilotWheel.current = 0;
    }
  }, [root, mode, !!pilot]);

  function navigate(event: WheelEvent | React.WheelEvent, camera?: CameraNavigation) {
    const { deltaX, deltaY } = event;
    if (!deltaX && !deltaY) return;
    const now = performance.now();
    if (now < ignoreWheelUntil.current) {
      ignoreWheelUntil.current = now + wheelIdleMs;
      return;
    }
    if (!camera) return;
    if (pilot) lastPilotWheel.current = now;
    if (mode === 'scene') showOrbitPoint();
    if (event.ctrlKey) {
      panUntil.current = 0;
      camera.changeOffset(deltaY * 0.01);
    } else if (event.metaKey || now < panUntil.current) {
      // Momentum events can arrive without Command after the fingers leave the trackpad.
      panUntil.current = now + wheelIdleMs;
      const height = (event.currentTarget as HTMLElement).getBoundingClientRect().height;
      if (pilot) pilot.pan(deltaX, deltaY, height);
      else {
        const scale = panScale(renderer.view.captureLens(), height, renderer.camera.offset);
        renderer.camera.pan(deltaX * scale, -deltaY * scale);
      }
    } else {
      camera.changeRotation(deltaX * 0.2, deltaY * 0.2);
    }
  }

  const editor = mode === 'scene' ? renderer.camera : undefined;
  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (event) => {
    // Scene overlays can also receive wheel events. Ignore bars around a fitted camera image.
    event.stopPropagation();
    navigate(event, scene?.cancelViewportDrag ? undefined : editor);
  };

  const canvasWheel = (event: WheelEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (pilot) navigate(event, pilot);
    else if (editor && !scene?.cancelViewportDrag) navigate(event, editor);
  };

  return <Canvas3d renderer={renderer} renderScale={renderScale} outputAspect={outputAspect}
    className={pilot ? styles.pilotFrame : mode === 'camera' ? styles.cameraFrame : undefined} onWheel={handleWheel}
    onCanvasWheel={pilot || editor ? canvasWheel : undefined}
    pointerHandlers={pilot?.pointerHandlers ?? (mode !== 'output'
      ? { ...meshDrag.pointerHandlers, onPointerDown: handleViewportPointerDown } : undefined)}>
    {scene && mode === 'scene' && <SceneOverlay key={scene.id} renderer={renderer} scene={scene} />}
    {root && mode === 'scene' && <div key={`orbit-${root.id}`} ref={marker} aria-hidden="true"
      data-kind="orbit-point" className={styles.orbitPoint} />}
    {children}
  </Canvas3d>;
});
