import React from 'react';
import styles from './CurveEditor.module.scss';
import CurveEditorPopup from './CurveEditorPopup';
import type PSCurve from '../Renderer/Properties/PSCurve';

export type CurveHistory = {
  begin(): boolean;
  previewApplied(): boolean;
  commit(): void;
  cancel(): void;
};

export type CurveEditorProps = {
  value: PSCurve;
  secondCurve?: PSCurve;
  axis?: string;
  isOverride: boolean;
  disabled?: boolean;
  range: [number, number];
  onRangeChange(range: [number, number]): void;
  onRangeEditEnd?: () => void;
  history?: CurveHistory;
  onCurveCommit?: () => void;
};

export default function CurveEditor(props: CurveEditorProps) {
  const [anchor, setAnchor] = React.useState<HTMLButtonElement>();
  const name = props.secondCurve ? 'Curves' : 'Curve';
  const label = [props.axis, name].filter(Boolean).join(' ');
  return (
    <div className={styles.sample}>
      <button type="button" aria-label={label} aria-expanded={!!anchor} disabled={props.disabled}
        onClick={event => {
          event.stopPropagation();
          setAnchor(event.currentTarget);
        }}>{name}</button>
      {anchor && <CurveEditorPopup {...props} anchor={anchor} onClose={() => setAnchor(undefined)} />}
    </div>
  );
}
