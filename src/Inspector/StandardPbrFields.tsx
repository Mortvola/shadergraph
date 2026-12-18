import React from 'react';
import { runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import ColorPicker from '../Color/ColorPicker';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import type { PropertyInterface } from '../Renderer/ShaderBuilder/Types';
import { standardPbr, type StandardPbrInput } from '../Renderer/shaders/descriptors/StandardPbr';
import { useStores } from '../State/store';
import type { MaterialItemInterface } from '../State/types';
import styles from './Material.module.scss';
import NumberInput from './NumberInput';

const unit = (value: number) => Math.min(1, Math.max(0, value));

const MapSelect = observer(({ item, input, label }: {
  item: MaterialItemInterface, input: StandardPbrInput, label: string,
}) => {
  const { project } = useStores();
  const field = item.properties.find(p => p.name === input + 'Map');
  if (!field) return null;
  const textures = project.getAllItemsOfType('texture').filter(t => t.itemId !== null);
  const id = field.value.value;
  const selected = typeof id === 'number' && id > 0 ? id : null;
  const title = input === 'baseColor'
    ? 'Multiplies the tint by the sRGB texture. Use white for the original color.'
    : `Multiplies ${label} by the linear red channel. Set ${label} to 1 for the full map value.`;
  return (
    <label className={styles.map} title={title}>
      <span>{label} Map</span>
      <select aria-label={label + ' Map'} value={selected ?? ''} onChange={event => {
        const next = Number(event.target.value) || null;
        runInAction(() => { field.value.value = next; });
        if (selected && next) {
          void materialManager.applyPropertyValues(item);
        } else {
          materialManager.refreshMaterial(item.id);
          void materialManager.saveItem(item);
        }
      }}>
        <option value="">None</option>
        {selected && !textures.some(t => t.itemId === selected) &&
          <option value={selected}>Missing texture ({selected})</option>}
        {textures.map(t => <option key={t.id} value={t.itemId!}>{t.name}</option>)}
      </select>
    </label>
  );
});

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
      <MapSelect item={item} input="baseColor" label="Base Color" />
      {scalar('metallic', 'Metallic')}
      <MapSelect item={item} input="metallic" label="Metallic" />
      {scalar('roughness', 'Roughness')}
      <MapSelect item={item} input="roughness" label="Roughness" />
    </div>
  );
});

export default StandardPbrFields;
