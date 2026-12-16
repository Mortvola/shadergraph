import React from 'react';
import styles from './ColorPicker.module.scss';
import useColorDrag, { type ColorGestureHandlers } from './useColorDrag';

export default function GradientKey({
  label, position, selected, select, fixed, disabled, ...handlers
}: ColorGestureHandlers & {
  label: string;
  position: number;
  selected: boolean;
  fixed: boolean;
  disabled: boolean;
  select(): void;
  move(clientX: number): void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const drag = useColorDrag({ ...handlers, disabled: disabled || fixed });
  React.useLayoutEffect(() => {
    if (selected) ref.current?.focus({ preventScroll: true });
  }, [selected]);

  return <div ref={ref} role="button" aria-label={label} aria-pressed={selected}
    className={styles.key + (selected ? ' ' + styles.selected : '')}
    style={{ left: position * 100 + '%', cursor: fixed ? 'pointer' : 'grab' }}
    tabIndex={disabled ? -1 : 0} onFocus={select}
    onClick={event => {
      event.stopPropagation();
      if (!disabled) select();
    }} {...drag} />;
}
