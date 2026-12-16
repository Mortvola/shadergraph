import React from 'react';
import { createPortal } from 'react-dom';
import styles from './CurveEditor.module.scss';
import { observer } from 'mobx-react-lite';
import CurveGraph from './CurveGraph';
import type { CurveEditorProps } from './CurveEditor';
import NumberInput from '../Inspector/NumberInput';

type PropsType = CurveEditorProps & {
  onClose(): void;
  anchor: HTMLElement;
};

const CurveEditorPopup = observer(function CurveEditorPopup({ onClose, anchor, ...editor }: PropsType) {
  const { range, history, onRangeChange, onRangeEditEnd, disabled } = editor;
  const ref = React.useRef<HTMLDivElement>(null);
  const popupRef = React.useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState<React.CSSProperties>({ visibility: 'hidden' });

  React.useLayoutEffect(() => {
    const wrapper = ref.current;
    const popup = popupRef.current;

    if (!wrapper || !popup) {
      return;
    }

    const updatePosition = () => {
      const viewport = wrapper.getBoundingClientRect();
      const trigger = anchor.getBoundingClientRect();
      const { width, height } = popup.getBoundingClientRect();
      const margin = 8;
      const spaceAbove = trigger.top - viewport.top - margin;
      const spaceBelow = viewport.bottom - trigger.bottom - margin;
      const above = height <= spaceAbove || spaceAbove > spaceBelow && height > spaceBelow;
      const preferredTop = above ? trigger.top - viewport.top - height : trigger.bottom - viewport.top;
      const preferredLeft = trigger.left - viewport.left;

      setPosition({
        left: Math.max(margin, Math.min(preferredLeft, viewport.width - width - margin)),
        top: Math.max(margin, Math.min(preferredTop, viewport.height - height - margin)),
      });
    }

    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [anchor]);

  React.useEffect(() => {
    if (position.visibility !== 'hidden') popupRef.current?.querySelector('svg')?.focus({ preventScroll: true });
  }, [position.visibility]);

  const input = (index: 0 | 1) => (
    <NumberInput ariaLabel={index ? 'Range end' : 'Range start'} value={range[index]} readOnly={disabled}
      onEditCancel={history?.cancel} onInvalidInput={history?.cancel} onEditEnd={onRangeEditEnd}
      onChange={next => {
        const pair: [number, number] = [...range];
        pair[index] = next;
        onRangeChange(pair);
      }} />
  );

  return createPortal(
    <div ref={ref} className={styles.wrapper} onClick={onClose}>
      <div ref={popupRef} className={styles.popup} style={position}
        onClick={e => e.stopPropagation()} onKeyDown={e => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}>
        <div className={styles.range}>{input(1)}{input(0)}</div>
        <CurveGraph {...editor} />
      </div>
    </div>,
    document.body,
  );
});

export default CurveEditorPopup;
