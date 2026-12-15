import React from 'react';
import styles from './CurveEditor.module.scss'
import { observer } from 'mobx-react-lite';
import CurveEditorPopup from './CurveEditorPopup';
import type PSCurve from '../Renderer/Properties/PSCurve';

type PropsType = {
  value: PSCurve,
  secondCurve?: PSCurve,
  axis?: string,
  isOverride: boolean,
  disabled?: boolean,
  range?: [number, number],
  onRangeChange?: (range: [number, number]) => void,
  onRangeEditEnd?: () => void,
  onCurveCommit?: () => void,
}

const CurveEditor: React.FC<PropsType> = observer(({
  value,
  secondCurve,
  axis,
  isOverride,
  disabled,
  range,
  onRangeChange,
  onRangeEditEnd,
  onCurveCommit,
}) => {
  const [active, setActive] = React.useState<{ anchor: HTMLButtonElement, index: 0 | 1 }>();
  const selected = active?.index === 1 ? secondCurve : value;

  const trigger = (index: 0 | 1) => {
    const name = index === 0 ? 'A' : 'B';
    const label = [axis, 'Curve', secondCurve && name].filter(Boolean).join(' ');
    return (
      <button
        type="button"
        title={secondCurve ? label + ' (shared range)' : label}
        aria-label={label}
        disabled={disabled}
        onClick={(event) => {
          event.stopPropagation();
          setActive({ anchor: event.currentTarget, index });
        }}
      >
        {secondCurve ? name : 'Curve'}
      </button>
    );
  };

  return (
    <div className={styles.sample}>
      {trigger(0)}
      {secondCurve && trigger(1)}
      {active && selected && (
        <CurveEditorPopup
          value={selected}
          isOverride={isOverride}
          range={range}
          onRangeChange={onRangeChange}
          onRangeEditEnd={onRangeEditEnd}
          onCurveCommit={onCurveCommit}
          disabled={disabled}
          onClose={() => setActive(undefined)}
          anchor={active.anchor}
        />
      )}
    </div>
  );
});

export default CurveEditor;
