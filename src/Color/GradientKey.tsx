import React from 'react';
import styles from './ColorPicker.module.scss';
import type { ColorGestureHandlers } from './ColorSlider';

type PropsType = ColorGestureHandlers & {
  disabled?: boolean,
  id: number,
  position: number,
  selected?: boolean,
  onClick?: (id: number) => void,
  onMove?: (id: number, clientX: number) => void,
}

const GradientKey: React.FC<PropsType> = ({
  id,
  position,
  selected = false,
  onClick,
  onMove,
  onGestureStart,
  onGestureEnd,
  disabled,
}) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ pointerId: number, offset: number }>();

  // Set the focus on the key if it is selected when it mounts.
  React.useEffect(() => {
    if (selected) {
      const element = ref.current;

      if (element) {
        element.focus();
      }
    }
  }, [selected])

  const handleClick: React.MouseEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation();

    if (onClick) {
      onClick(id)
    }
  }

  const handleFocus = () => {
    if (onClick) {
      onClick(id)
    }
  }

  const handlePointerDown: React.PointerEventHandler<HTMLDivElement> = (event) => {
    const element = ref.current;
    if (element && !disabled && !drag.current) {
      element.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, offset: event.clientX - element.getBoundingClientRect().left };
      onGestureStart?.();
    }
  };

  const handlePointerMove: React.PointerEventHandler<HTMLDivElement> = (event) => {
    if (!disabled && drag.current?.pointerId === event.pointerId) {
      // The rotated 12px key has a horizontal radius of about 8.5px.
      onMove?.(id, event.clientX - drag.current.offset + 8.5);
    }
  };

  const finishDrag: React.PointerEventHandler<HTMLDivElement> = (event) => {
    if (drag.current?.pointerId !== event.pointerId) {
      return;
    }
    drag.current = undefined;
    const element = ref.current;
    if (element?.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId);
    }
    onGestureEnd?.();
  };

  return (
    <div
      ref={ref}
      className={`${styles.key} ${selected ? styles.selected : ''}`}
      style={{ left: `${position}px` }}
      onClick={handleClick}
      tabIndex={0}
      onFocus={handleFocus}
      onPointerDownCapture={handlePointerDown}
      onPointerMoveCapture={handlePointerMove}
      onPointerUpCapture={finishDrag}
      onPointerCancel={finishDrag}
      onLostPointerCapture={finishDrag}
    />
  )
}

export default GradientKey;
