import React from 'react';
import { observer } from 'mobx-react-lite';
import { Button } from 'react-bootstrap';
import { MinusIcon, PlusIcon } from 'lucide-react';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import { burstValidators, type BurstDescriptor, type PSValueDescriptor } from '../../Renderer/ParticleSystem/Types';
import type { Burst } from '../../Renderer/Properties/PSBursts';
import type SceneNode from '../../Scene/Types/SceneNode';
import { useInspectorField } from '../Fields/Binding';
import { particleFields } from '../Fields/ParticleFields';
import NumberInput from '../NumberInput';
import Property from '../Property';
import { ValueInput } from './PSValueInput';
import styles from './PSEmissions.module.scss';

const spec = particleFields.bursts;

const burstFields = [
  ['time', 'Time'],
  ['cycles', 'Cycles'],
  ['interval', 'Interval'],
  ['probability', 'Probability'],
] as const;

const burstHints = {
  time: 'Seconds from the start of each period (zero or greater)',
  cycles: 'Whole number of bursts (zero repeats until the period ends)',
  interval: 'Seconds between bursts (greater than zero)',
  probability: 'Chance per burst (0 to 1)',
};

const PSEmissions = observer(function PSEmissions({ node, owner }: {
  node: SceneNode;
  owner: ParticleSystemProps;
}) {
  const field = useInspectorField(node, spec, owner);
  const { emissions } = owner;
  const rows = emissions.bursts.get();
  const [activeKey, setActiveKey] = React.useState<string>();
  const locked = field.readOnly;

  // Apply structural edits to the actual rows first. Two identical descriptors
  // cannot tell us which row was removed. History stores only the ordered list.
  function replaceRows(next: Burst[], selected?: string) {
    if (!field.begin()) return;
    emissions.bursts.replace(next, field.override);
    if (!field.previewApplied()) return field.cancel();
    field.commit();
    setActiveKey(selected);
  }

  function change(row: Burst, patch: Partial<BurstDescriptor>, discrete = false) {
    const index = rows.indexOf(row);
    if (index < 0 || field.readOnly) return;
    if (!discrete && !field.previewing && !field.begin()) return;
    const next = field.value;
    next[index] = { ...next[index], ...patch };
    if (discrete) field.set(next);
    else if (!field.preview(next)) field.cancel();
  }

  function count(row: Burst, patch: PSValueDescriptor, discrete = false) {
    change(row, { count: { ...row.count.toDescriptor(false), ...patch } }, discrete);
  }

  const input = (row: Burst, property: typeof burstFields[number][0], label: string) => (
    <td key={property}>
      <NumberInput ariaLabel={label} value={row[property]} title={burstHints[property]}
        onChange={value => {
          if (burstValidators[property](value)) change(row, { [property]: value });
          else field.cancel();
        }}
        onEditEnd={field.commit} onEditCancel={field.cancel} onInvalidInput={field.cancel} readOnly={locked} />
    </td>
  );

  return (
    <div key={field.key} className={styles.bursts}>
      <Property label={spec.label} property={field} actions={field.actions}
        sceneNode={node} componentType={spec.componentType} propertyPath={spec.propertyPath} />
      <table className={styles.table} aria-label={spec.label}>
        <thead><tr>
          <th>Time</th>
          <th>Count</th>
          {burstFields.slice(1).map(([key, label]) => <th key={key}>{label}</th>)}
        </tr></thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.key} aria-selected={activeKey === row.key}
              onFocusCapture={() => setActiveKey(row.key)}
              onPointerDownCapture={() => { if (!locked) setActiveKey(row.key); }}>
              {input(row, 'time', 'Time')}
              <td>
                <ValueInput value={row.count} history={field} readOnly={locked}
                  onType={type => count(row, { type }, true)}
                  onBounds={value => count(row, { value })} onRange={curveRange => count(row, { curveRange })} />
              </td>
              {burstFields.slice(1).map(([key, label]) => input(row, key, label))}
            </tr>
          ))}
        </tbody>
      </table>
      <Button className={styles.iconButton} aria-label="Add burst" disabled={locked} onClick={() => {
        const burst = emissions.createBurst();
        replaceRows([...rows, burst], burst.key);
      }}>
        <PlusIcon size={12} />
      </Button>
      <Button className={styles.iconButton} aria-label="Delete selected burst"
        onClick={() => replaceRows(rows.filter(row => row.key !== activeKey))}
        disabled={locked || !rows.some(row => row.key === activeKey)}>
        <MinusIcon size={12} />
      </Button>
    </div>
  );
});

export default PSEmissions;
