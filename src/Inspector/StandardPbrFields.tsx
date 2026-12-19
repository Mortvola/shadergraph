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
  const title = {
    baseColor: 'Multiplies the tint by the sRGB texture. Use white for the original color.',
    metallic: 'Multiplies Metallic by the linear red channel. Set Metallic to 1 for the full map value.',
    roughness: 'Multiplies Roughness by the linear red channel. Set Roughness to 1 for the full map value.',
    occlusion: 'Reads occlusion from the linear red channel for indirect lighting.',
    normal: 'Linear RGB tangent-space normal map. Use DirectX to invert the green channel.',
    orm: 'Linear channels: red for occlusion, green for roughness and blue for metallic.',
  }[input];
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

  const scalar = (name: string, label: string, max = 1) => {
    const field = item.properties.find(p => p.name === name);
    if (!field || typeof field.value.value !== 'number') return null;
    const value = field.value.value;
    const change = (next: number) => update(field, Math.min(max, Math.max(0, next)));
    return (
      <div className={styles.scalar}>
        <span>{label}</span>
        <input
          type="range" aria-label={label + ' slider'} min={0} max={max} step={0.01} value={value}
          onChange={event => change(event.target.valueAsNumber)}
          onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit}
        />
        <NumberInput ariaLabel={label} value={value} onChange={change} onEditEnd={commit} />
      </div>
    );
  };

  const convention = item.properties.find(p => p.name === 'normalConvention');
  const mode = item.properties.find(p => p.name === 'mapMode');
  const packed = mode?.value.value === 'orm';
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
      {mode && (
        <label className={styles.map}>
          <span>Map Mode</span>
          <select aria-label="Map Mode" value={packed ? 'orm' : 'separate'} onChange={event => {
            runInAction(() => { mode.value.value = event.target.value; });
            materialManager.refreshMaterial(item.id);
            void materialManager.saveItem(item);
          }}>
            <option value="separate">Separate Maps</option>
            <option value="orm">Packed ORM</option>
          </select>
        </label>
      )}
      {packed && <MapSelect item={item} input="orm" label="ORM" />}
      {scalar('metallic', 'Metallic')}
      {!packed && <MapSelect item={item} input="metallic" label="Metallic" />}
      {scalar('roughness', 'Roughness')}
      {!packed && <MapSelect item={item} input="roughness" label="Roughness" />}
      {scalar('clearCoat', 'Clear Coat')}
      {scalar('coatRoughness', 'Coat Roughness')}
      {scalar('occlusionStrength', 'Occlusion Strength')}
      {!packed && <MapSelect item={item} input="occlusion" label="Occlusion" />}
      <small>Occlusion is stored for indirect lighting. Direct lighting is unchanged.</small>
      <MapSelect item={item} input="normal" label="Normal" />
      {scalar('normalStrength', 'Normal Strength', 2)}
      {convention && (
        <label className={styles.map}>
          <span>Normal Convention</span>
          <select aria-label="Normal Convention" value={String(convention.value.value)} onChange={event => {
            runInAction(() => { convention.value.value = event.target.value; });
            materialManager.refreshMaterial(item.id);
            void materialManager.saveItem(item);
          }}>
            <option value="opengl">OpenGL (+Y)</option>
            <option value="directx">DirectX (−Y)</option>
          </select>
        </label>
      )}
    </div>
  );
});

export default StandardPbrFields;
