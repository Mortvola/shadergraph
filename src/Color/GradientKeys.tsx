import React from 'react';
import { observer } from 'mobx-react-lite';
import type { AlphaGradientKey, ColorGradientKey } from '../Renderer/ParticleSystem/Types';
import type { ColorGestureHandlers } from './useColorDrag';
import GradientKey from './GradientKey';
import styles from './ColorPicker.module.scss';

const GradientKeys = observer(function GradientKeys({
  keys, label, selected, select, add, move, disabled, ...handlers
}: ColorGestureHandlers & {
  keys: (AlphaGradientKey | ColorGradientKey)[];
  label: string;
  selected?: number;
  select(id: number): void;
  add(position: number): void;
  move(id: number, position: number): void;
  disabled: boolean;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  function position(clientX: number) {
    const rect = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }
  return <div ref={ref} className={styles.keys} aria-label={label + ' keys'}
    onClick={event => {
      if (!disabled) add(position(event.clientX));
    }}>
    {keys.map((key, i) => <GradientKey key={key.id} label={label + ' key ' + (i + 1)}
      position={key.position} fixed={i === 0 || i === keys.length - 1}
      selected={selected === key.id} select={() => select(key.id)}
      move={x => move(key.id, position(x))} disabled={disabled} {...handlers} />)}
  </div>;
});

export default GradientKeys;
