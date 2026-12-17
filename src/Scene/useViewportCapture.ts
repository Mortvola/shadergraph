import React from 'react';
import type { SceneInterface } from './Types/Types';

// A scene can leave the viewport before React runs cleanup. Let navigation
// release capture and roll back the gesture before it drains pending saves.
export default function useViewportCapture<T extends { pointerId: number }>(
  scene: SceneInterface | undefined, enabled = true,
) {
  const drag = React.useRef<T>();
  const finish = React.useRef<(cancelled: boolean) => void>();
  const root = scene?.root;
  React.useLayoutEffect(() => () => finish.current?.(true), [scene, root, enabled]);

  const capture = React.useCallback((target: HTMLElement, state: T, end: (cancelled: boolean) => void) => {
    if (!scene || !enabled || scene.root !== root) {
      end(true);
      return;
    }
    const cancel = () => finish.current?.(true);
    finish.current = cancelled => {
      finish.current = undefined;
      drag.current = undefined;
      if (scene.cancelViewportDrag === cancel) scene.cancelViewportDrag = undefined;
      if (target.hasPointerCapture(state.pointerId)) target.releasePointerCapture(state.pointerId);
      end(cancelled);
    };
    drag.current = state;
    scene.cancelViewportDrag = cancel;
    target.setPointerCapture(state.pointerId);
  }, [scene, root, enabled]);

  return { drag, capture, finish };
}
