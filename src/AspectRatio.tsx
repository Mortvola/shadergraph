import React from 'react';
import { aspectRatio } from './Renderer/Viewport';
import styles from './MainView.module.scss';

const presets = {
  Free: undefined,
  '16:9': 16 / 9,
  '16:10': 16 / 10,
  '4:3': 4 / 3,
  '1:1': 1,
  '9:16': 9 / 16,
};

export type Framing = { preset: keyof typeof presets | 'Custom'; width: string; height: string; aspect?: number };
export const initialFraming: Framing = { preset: 'Free', width: '16', height: '9' };

export default function AspectRatio({ value, onChange }: { value: Framing; onChange: (next: Framing) => void }) {
  const custom = aspectRatio(Number(value.width), Number(value.height));
  function update(next: Framing) {
    const aspect = next.preset === 'Custom'
      ? aspectRatio(Number(next.width), Number(next.height)) ?? value.aspect
      : presets[next.preset];
    onChange({ ...next, aspect });
  }

  return (
    <div className="dropdown-item">
      <label>
        Aspect Ratio{' '}
        <select value={value.preset} onChange={event =>
          update({ ...value, preset: event.currentTarget.value as Framing['preset'] })}>
          {Object.keys(presets).map(name => <option key={name}>{name}</option>)}
          <option>Custom</option>
        </select>
      </label>
      {value.preset === 'Custom' && <>
        <div className={styles.customAspect}>
          <input type="number" min="0" step="any" aria-label="Aspect width" aria-invalid={!custom}
            value={value.width} onChange={event => update({ ...value, width: event.currentTarget.value })} />
          <span>:</span>
          <input type="number" min="0" step="any" aria-label="Aspect height" aria-invalid={!custom}
            value={value.height} onChange={event => update({ ...value, height: event.currentTarget.value })} />
        </div>
        {!custom && <small role="status">Enter two positive values</small>}
      </>}
    </div>
  );
}
