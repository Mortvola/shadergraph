import React from 'react';
import { mat4 } from 'wgpu-matrix';
import type Playback from '../Animation/Playback';
import type Renderer from '../Renderer/Renderer';
import type { CameraPose } from '../Renderer/RenderView';
import { degToRad } from '../Renderer/Math';
import { panScale, viewportPoint, wheelIdleMs } from '../Renderer/Viewport';
import { cameraWriteRestriction, editableCamera } from './CameraAuthoring';
import CameraPilotSession from './CameraPilotSession';
import type SceneNode from './Types/SceneNode';

type Pointer = React.PointerEvent<HTMLCanvasElement>;
type Drag = {
  canvas: HTMLCanvasElement;
  pointerId: number;
  x: number;
  y: number;
  panScale: number;
};
type Gesture = {
  drag?: Drag;
  timer?: number;
  yaw: number;
  pitch: number;
  start: CameraPose;
  pose: CameraPose;
  position: number[];
};

export default function useCameraPilot(renderer: Renderer, node?: SceneNode, playback?: Playback) {
  const [session, setSession] = React.useState<CameraPilotSession>();
  const [preview, setPreview] = React.useState(false);
  const previewActive = React.useRef(false);
  const [error, setError] = React.useState<string>();
  const gesture = React.useRef<Gesture>();
  const onPreviewChange = React.useCallback((active: boolean) => {
    if (active) node?.scene.cancelCameraPilot?.();
    previewActive.current = active;
    setPreview(active);
  }, [node]);

  const camera = node?.cameraRuntime;
  const blocked = !node || !camera || !node.active ? 'Choose an active camera to pilot.'
    : !editableCamera(node) ? 'This camera placement is read-only.'
      : cameraWriteRestriction({ renderer, mode: 'camera', playback }, preview, node.parent, 'camera')
        ?? (!session && node.scene.transformSavePending ? 'Wait for the current transform edit to finish.' : undefined);
  const enabled = session && session.node === node && (!blocked || session.pending)
    && !preview && !playback?.active && !playback?.solo;

  React.useLayoutEffect(() => {
    if (session && !enabled) session.cancel();
  }, [session, enabled]);

  React.useLayoutEffect(() => {
    if (!session) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      session.cancel();
    };
    const visibility = () => {
      if (document.hidden) session.cancel();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', session.cancel);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', session.cancel);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', session.cancel);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', session.cancel);
      session.cancel();
    };
  }, [session, renderer, camera, playback]);

  function release() {
    const current = gesture.current?.drag;
    window.clearTimeout(gesture.current?.timer);
    gesture.current = undefined;
    if (current?.canvas.hasPointerCapture(current.pointerId)) current.canvas.releasePointerCapture(current.pointerId);
  }

  function enter() {
    if (!node || blocked || document.hidden) return;
    setError(undefined);
    const next = CameraPilotSession.open(node, renderer, () => previewActive.current, () => {
      release();
      setSession(undefined);
    });
    if (next) setSession(next);
  }

  function begin() {
    if (document.hidden) {
      session?.cancel();
      return;
    }
    if (gesture.current) return gesture.current;
    const start = session?.begin();
    if (!start) return;
    const current: Gesture = {
      start, yaw: 0, pitch: 0, position: mat4.getTranslation(start.cameraToWorld, [0, 0, 0]),
      pose: { cameraToWorld: mat4.clone(start.cameraToWorld), poseRevision: 0 },
    };
    gesture.current = current;
    return current;
  }

  function finish() {
    release();
    if (document.hidden) session?.cancel();
    else void session?.commit();
  }

  function sample(current: Gesture, yaw: number, pitch: number, x = 0, y = 0, z = 0) {
    const { start, pose, position } = current;
    const matrix = pose.cameraToWorld;
    if (yaw || pitch) {
      // Preserve roll and any translation from earlier pan or dolly input.
      current.yaw += yaw;
      current.pitch += pitch;
      mat4.rotateY(start.cameraToWorld, degToRad(current.yaw), matrix);
      mat4.rotateX(matrix, degToRad(current.pitch), matrix);
    }
    // Accumulate small trackpad deltas in double precision along the current camera axes.
    for (let i = 0; i < 3; i++) {
      position[i] += matrix[i] * x + matrix[4 + i] * y + matrix[8 + i] * z;
    }
    mat4.setTranslation(matrix, position, matrix);
    try {
      session?.preview(pose);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not preview the camera pose.');
    }
  }

  function wheel(yaw: number, pitch: number, distance: number, x = 0, y = 0) {
    if (!yaw && !pitch && !distance && !x && !y) return;
    const current = begin();
    if (!current) return;
    // While dragging, pointer release owns the combined edit.
    if (!current.drag) {
      window.clearTimeout(current.timer);
      current.timer = window.setTimeout(finish, wheelIdleMs);
    }
    sample(current, yaw, pitch, x, y, distance);
  }

  function down(event: Pointer) {
    if (!camera || gesture.current?.drag || (event.button !== 0 && event.button !== 1)) return;
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    if (!viewportPoint(bounds, event.clientX, event.clientY)) return;
    event.preventDefault();
    const current = begin();
    if (!current) return;
    window.clearTimeout(current.timer);
    current.drag = {
      canvas, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      panScale: event.button === 1 ? panScale(camera, bounds.height) : 0,
    };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      session?.cancel();
    }
  }

  function move(event: Pointer) {
    const current = gesture.current;
    const drag = current?.drag;
    if (!current || !drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!dx && !dy) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.panScale) sample(current, 0, 0, -dx * drag.panScale, dy * drag.panScale);
    else sample(current, -dx * 0.2, -dy * 0.2);
  }

  function up(event: Pointer) {
    if (gesture.current?.drag?.pointerId !== event.pointerId) return;
    move(event);
    if (gesture.current) finish();
  }

  function cancel(event: Pointer) {
    if (gesture.current?.drag?.pointerId === event.pointerId) session?.cancel();
  }

  const pilot = enabled ? {
    pointerHandlers: {
      onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: cancel, onLostPointerCapture: cancel,
    },
    pan: (dx: number, dy: number, height: number) => {
      if (!camera) return;
      const scale = panScale(camera, height);
      wheel(0, 0, 0, dx * scale, -dy * scale);
    },
    changeRotation: (yaw: number, pitch: number) => wheel(yaw, pitch, 0),
    // Match the editor's offset sensitivity at its default five-unit distance.
    changeOffset: (delta: number) => wheel(0, 0, delta * 5 / 16),
  } : undefined;
  const pilotControls = enabled ? (
    <button type="button" onClick={session.cancel} title="Exit piloting and cancel unfinished movement (Escape)">
      Exit Pilot
    </button>
  ) : <>
    <button type="button" disabled={!!blocked} onClick={enter}
      title={blocked ?? ('Scroll or left-drag to look around. Pinch or Ctrl+wheel to dolly. '
        + 'Command+scroll or middle-drag to pan. Press Escape to exit.')}>Pilot Camera</button>
    {error && <small role="alert">{error}</small>}
  </>;
  return { pilot, pilotControls, onPreviewChange };
}
