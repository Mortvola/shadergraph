import React from 'react';
import { MoveHorizontal } from 'lucide-react';
import styles from './Properties/Properties.module.scss';

type PropsType = {
  value: number,
  index?: number,
  label?: string,
  onChange: (value: number, index?: number) => void,
  style?: React.CSSProperties,
  compact?: boolean,
}

const Float: React.FC<PropsType> = ({
  value,
  index,
  label,
  onChange,
  style,
  compact = true,
}) => {
  const [draft, setDraft] = React.useState<string | null>(null);
  const drag = React.useRef<{ pointerId: number; start: number; x: number; current: number } | null>(null);

  const changeValue = (next: number) => {
    onChange(next, index);
  };

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    const text = event.target.value;
    setDraft(text);
    const next = parseFloat(text);
    if (Number.isFinite(next)) {
      changeValue(next);
    }
  };

  const startDrag: React.PointerEventHandler<HTMLButtonElement> = (event) => {
    event.stopPropagation();
    if (!event.isPrimary || event.button !== 0 || drag.current) {
      return;
    }

    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, start: value, x: event.clientX, current: value };
    setDraft(null);
  };

  const moveDrag: React.PointerEventHandler<HTMLButtonElement> = (event) => {
    const active = drag.current;
    if (active?.pointerId !== event.pointerId) {
      return;
    }

    const delta = event.clientX - active.x;
    active.x = event.clientX;
    if (delta === 0) {
      return;
    }
    const next = Number((active.current + delta * (event.shiftKey ? 0.001 : 0.01)).toPrecision(12));
    if (next !== active.current && Number.isFinite(next)) {
      active.current = next;
      changeValue(next);
    }
  };

  const cancelDrag = (button: HTMLButtonElement) => {
    const active = drag.current;
    if (active) {
      drag.current = null;
      if (active.current !== active.start) {
        changeValue(active.start);
      }
      if (button.hasPointerCapture(active.pointerId)) {
        button.releasePointerCapture(active.pointerId);
      }
    }
  };

  return (
    <span className={styles.numberField} onClick={(event) => event.stopPropagation()}>
      {label}
      <button
        type="button"
        className={styles.numberDrag}
        aria-label={`Adjust ${label ?? 'value'}`}
        title="Drag to adjust. Hold Shift for finer changes."
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerCancel={(event) => cancelDrag(event.currentTarget)}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && drag.current) {
            event.stopPropagation();
            cancelDrag(event.currentTarget);
          } else if (!drag.current && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? 0.001 : 0.01;
            const next = Number((value + (event.key === 'ArrowRight' ? step : -step)).toPrecision(12));
            if (next !== value && Number.isFinite(next)) {
              changeValue(next);
            }
          }
        }}
      >
        <MoveHorizontal size={14} aria-hidden="true" />
      </button>
      <input
        className={compact ? styles.compactFloat : styles.float}
        style={style}
        value={draft ?? value.toString()}
        onChange={handleChange}
        onBlur={() => setDraft(null)}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      />
    </span>
  );
};

export default Float;
