import React from 'react';
import styles from './ColorPicker.module.scss';
import useColorDrag, { type ColorGestureHandlers } from './useColorDrag';

export type { ColorGestureHandlers };
export type ChannelProps = ColorGestureHandlers & {
  disabled?: boolean;
  numeric?: {
    onEditEnd?: () => void;
    onEditCancel?: () => void;
    onInvalidInput?: () => void;
    readOnly?: boolean;
  };
};

type PropsType = ColorGestureHandlers & {
  value?: number;
  className?: string;
  style?: React.CSSProperties;
  min?: number;
  max?: number;
  disabled?: boolean;
  onChange?: (value: number) => void;
};

export default function ColorSlider({
  className = '', style, value, min = 0, max = 100, onChange, ...handlers
}: PropsType) {
  const drag = useColorDrag({
    ...handlers, slider: true,
    move(clientX, element) {
      const rect = element.getBoundingClientRect();
      const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onChange?.(Math.round(min + (max - min) * fraction));
    },
  });
  const fraction = Math.max(0, Math.min(1, ((value ?? min) - min) / (max - min)));
  return (
    <div tabIndex={-1} className={styles.colorSlider + ' ' + className} style={style} {...drag}>
      <div style={{ left: 'calc(' + fraction * 100 + '% - 3px)' }} />
    </div>
  );
}
