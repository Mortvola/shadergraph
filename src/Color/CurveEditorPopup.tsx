import React from 'react';
import { createPortal } from 'react-dom';
import styles from './CurveEditor.module.scss';
import { observer } from 'mobx-react-lite';
import CurveGraph from './CurveGraph';
import type PSCurve from '../Renderer/Properties/PSCurve';
import NumberInput from '../Inspector/NumberInput';

type PropsType = {
  value: PSCurve,
  isOverride: boolean,
  range?: [number, number],
  onRangeChange?: (range: [number, number]) => void,
  onRangeEditEnd?: () => void,
  onCurveCommit?: () => void,
  disabled?: boolean,
  onClose: () => void,
  anchor: HTMLElement,
}

const CurveEditorPopup: React.FC<PropsType> = observer(({
  value,
  isOverride,
  range = [0, 1],
  onRangeChange,
  onRangeEditEnd,
  onCurveCommit,
  disabled,
  onClose,
  anchor,
}) => {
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
  }, [anchor])

  const handleClick: React.MouseEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation();
  }

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation();
    // if (event.code === 'Backspace' || event.code === 'Delete') {
    //   if (selectedAlphaId !== undefined) {
    //     deleteAlphaKey(selectedAlphaId)
    //   }
    //   else if (selectedColorId !== undefined) {
    //     deleteColorKey(selectedColorId)
    //   }
    // }
  }

  const handleMinRangeChange = (min: number) => {
    if (onRangeChange) {
      onRangeChange([min, range[1]])
    }
  }

  const handleMaxRangeChange = (max: number) => {
    if (onRangeChange) {
      onRangeChange([range[0], max])
    }
  }

  return (
    createPortal(
      <div
        ref={ref}
        className={styles.wrapper}
        onClick={onClose}
      >
        <div
          ref={popupRef}
          className={styles.popup}
          style={position}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
        >
          <div className={styles.range}>
          <NumberInput
              value={range[1]} onChange={handleMaxRangeChange} onEditEnd={onRangeEditEnd} readOnly={disabled}
            />
          <NumberInput
              value={range[0]} onChange={handleMinRangeChange} onEditEnd={onRangeEditEnd} readOnly={disabled}
            />
          </div>
          <div className={styles.graph}>
            <CurveGraph value={value} isOverride={isOverride} onCommit={onCurveCommit} disabled={disabled} />
          </div>
        </div>
      </div>,
      document.body,
    )
  )
})

export default CurveEditorPopup;
