import React from 'react';
import styles from './ColorPicker.module.scss';

export type ColorGestureHandlers = {
  onGestureStart?: () => void,
  onGestureEnd?: (cancelled?: boolean) => void,
};

type PropsType = ColorGestureHandlers & {
  value?: number,
  className?: string,
  style?: React.CSSProperties,
  min?: number,
  max?: number,
  onChange?: (value: number) => void,
}
const ColorSlider: React.FC<PropsType> = ({
  className = '',
  style,
  value,
  min = 0,
  max = 100,
  onChange,
  onGestureStart,
  onGestureEnd,
}) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const activePointer = React.useRef<number>();
  const [position, setPosition] = React.useState<number>(min);

  const updatePoint = (element: HTMLDivElement, event: React.PointerEvent) => {
    const rect = element.getBoundingClientRect();

    let pct = (event.clientX - rect.left) / rect.width;
    const newValue = Math.round(Math.max(min, Math.min(max, (max - min) * pct + min)));

    pct = (newValue ?? min) / (max - min + 1)
    setPosition(rect.width * pct - 3);

    if (onChange) {
      onChange(newValue)
    }
  }

  const handlePointerDown: React.PointerEventHandler<HTMLDivElement> = (event) => {
    const element = ref.current;

    if (element && activePointer.current === undefined) {
      element.setPointerCapture(event.pointerId);
      activePointer.current = event.pointerId;
      onGestureStart?.();
      updatePoint(element, event);
    }
  }

  const handlePointerMove: React.PointerEventHandler<HTMLDivElement> = (event) => {
    const element = ref.current;
    if (element && activePointer.current === event.pointerId) {
      updatePoint(element, event);
    }
  }

  const endGesture: React.PointerEventHandler<HTMLDivElement> = (event) => {
    if (activePointer.current === event.pointerId) {
      activePointer.current = undefined;
      onGestureEnd?.(event.type !== 'pointerup');
    }
  }

  const handlePointerUp: React.PointerEventHandler<HTMLDivElement> = (event) => {
    const element = ref.current;
    if (element && activePointer.current === event.pointerId) {
      updatePoint(element, event);
      endGesture(event);
      if (element.hasPointerCapture(event.pointerId)) {
        element.releasePointerCapture(event.pointerId);
      }
    }
  }

  React.useEffect(() => {
    const element = ref.current;

    if (element) {
      const rect = element.getBoundingClientRect();

      const pct = Math.max(0, Math.min(max, (value ?? min))) / (max - min + 1)

      setPosition(rect.width * pct - 3);
    }
  }, [max, min, value])

  return (
    <div
      ref={ref}
      className={`${styles.colorSlider} ${className}`}
      style={style}
      onPointerDownCapture={handlePointerDown}
      onPointerMoveCapture={handlePointerMove}
      onPointerUpCapture={handlePointerUp}
      onPointerCancel={endGesture}
      onLostPointerCapture={endGesture}
    >
      <div style={{ left: `${position}px` }} />
    </div>
  )
}

export default ColorSlider;
