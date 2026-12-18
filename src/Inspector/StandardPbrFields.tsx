import React from 'react';
import { runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import ColorPicker from '../Color/ColorPicker';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import type { PropertyInterface } from '../Renderer/ShaderBuilder/Types';
import { standardPbr } from '../Renderer/shaders/descriptors/StandardPbr';
import type { MaterialItemInterface } from '../State/types';
import styles from './Material.module.scss';
import NumberInput from './NumberInput';

const unit = (value: number) => Math.min(1, Math.max(0, value));

const StandardPbrFields = observer(({ item }: { item: MaterialItemInterface }) => {
  // Update all live placements during a gesture. Persist one snapshot at its end.
  const dirty = React.useRef(false);
  const commit = React.useCallback(() => {
    if (!dirty.current) return;
    dirty.current = false;
    if (item.shaderId === standardPbr.id) void materialManager.saveItem(item);
  }, [item]);
  React.useLayoutEffect(() => commit, [commit]);

  const update = (field: PropertyInterface, value: number | [number, number, number, number]) => {
    if (value === field.value.value) return;
    runInAction(() => { field.value.value = value; });
    dirty.current = true;
    void materialManager.previewPropertyValues(item);
  };

  const scalar = (name: string, label: string) => {
    const field = item.properties.find(p => p.name === name);
    if (!field || typeof field.value.value !== 'number') return null;
    const value = field.value.value;
    const change = (next: number) => update(field, unit(next));
    return (
      <div className={styles.scalar}>
        <span>{label}</span>
        <input
          type="range" aria-label={label + ' slider'} min={0} max={1} step={0.01} value={value}
          onChange={event => change(event.target.valueAsNumber)}
          onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit}
        />
        <NumberInput ariaLabel={label} value={value} onChange={change} onEditEnd={commit} />
      </div>
    );
  };

  const color = item.properties.find(p => p.name === 'baseColor');
  return (
    <div className={styles.standard}>
      {color && Array.isArray(color.value.value) && (
        <div className={styles.property}>
          <span>Base Color</span>
          <ColorPicker
            ariaLabel="Base Color" value={color.value.value}
            onChange={([r, g, b]) => update(color, [unit(r), unit(g), unit(b), 1])}
            onEditEnd={commit} onGestureEnd={commit}
          />
        </div>
      )}
      {scalar('metallic', 'Metallic')}
      {scalar('roughness', 'Roughness')}
    </div>
  );
});

export default StandardPbrFields;
