import React from 'react';
import { observer } from 'mobx-react-lite';
import type Gradient from '../Renderer/ParticleSystem/Gradient';
import styles from './ColorPicker.module.scss';
import GradientEditorPopup, { GradientStrip } from './GradientEditorPopup';

export type GradientHistory = {
  locked: boolean;
  begin(): boolean;
  commit(): void;
  cancel(): void;
  edit<T>(mutation: () => T, discrete?: boolean): T | undefined;
  step(direction: 'undo' | 'redo'): void;
};

const GradientEditor = observer(function GradientEditor({ value, second, history }: {
  value: Gradient;
  second?: Gradient;
  history: GradientHistory;
}) {
  const [anchor, setAnchor] = React.useState<HTMLButtonElement>();
  const gradients = second ? [value, second] : [value];
  return <>
    <button type="button" className={styles.gradientSample + ' ' + styles.checkerboard}
      aria-label={second ? 'Gradients' : 'Gradient'} aria-expanded={!!anchor} disabled={history.locked}
      onClick={event => setAnchor(event.currentTarget)}>
      {gradients.map((gradient, index) => <GradientStrip key={index} value={gradient} />)}
    </button>
    {anchor && <GradientEditorPopup gradients={gradients} history={history}
      rect={anchor.getBoundingClientRect()} onClose={() => setAnchor(undefined)} />}
  </>;
});

export default GradientEditor;
