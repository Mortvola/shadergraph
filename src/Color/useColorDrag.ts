import React from 'react';

export type ColorGestureHandlers = {
  onGestureStart?: () => boolean | void;
  onGestureEnd?: (cancelled?: boolean) => void;
};

export default function useColorDrag({
  onGestureStart, onGestureEnd, disabled, move, slider,
}: ColorGestureHandlers & {
  disabled?: boolean;
  move(clientX: number, element: HTMLDivElement): void;
  slider?: boolean;
}) {
  const drag = React.useRef<{ pointer: number; offset: number; element: HTMLDivElement }>();
  function finish(cancelled: boolean) {
    if (!drag.current) return;
    const { pointer, element } = drag.current;
    drag.current = undefined;
    if (element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer);
    onGestureEnd?.(cancelled);
  }
  React.useLayoutEffect(() => {
    if (disabled) finish(true);
  }, [disabled]);

  function end(event: React.PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    if (slider && event.type === 'pointerup' && !disabled) move(event.clientX, event.currentTarget);
    finish(!!disabled || event.type !== 'pointerup');
  }
  return {
    onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
      if (disabled || drag.current || event.button !== 0 || !event.isPrimary && event.pointerType === 'touch') return;
      const element = event.currentTarget;
      element.focus({ preventScroll: true });
      if (onGestureStart?.() === false) return;
      const rect = element.getBoundingClientRect();
      const offset = slider ? 0 : event.clientX - rect.left - rect.width / 2;
      element.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, offset, element };
      if (slider) move(event.clientX, element);
    },
    onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
      if (!disabled && drag.current?.pointer === event.pointerId) {
        move(event.clientX - drag.current.offset, event.currentTarget);
      }
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
      if (event.key === 'Escape' && drag.current) {
        event.stopPropagation();
        event.preventDefault();
        finish(true);
      }
    },
  };
}
