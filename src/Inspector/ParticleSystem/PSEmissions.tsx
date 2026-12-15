import React from 'react';
import { comparer } from 'mobx';
import { emissionRate } from '../../Properties/Components';
import { EMISSIONS_DEFAULTS, type default as Emissions } from '../../Renderer/ParticleSystem/Emissions';
import { burstValidators } from '../../Renderer/ParticleSystem/Types';
import { PSBursts, type Burst } from '../../Renderer/Properties/PSBursts';
import NumberInput from '../NumberInput';
import Property from '../Property';
import styles from './PSEmissions.module.scss';
import { Button } from 'react-bootstrap';
import { MinusIcon, PlusIcon } from 'lucide-react';
import PSValueInput from './PSValueInput';
import { observer } from 'mobx-react-lite';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';

type PropsType = {
  emissions: Emissions,
  sceneNode: SceneNode,
}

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

const PSEmissions: React.FC<PropsType> = observer(({ emissions, sceneNode }) => {
  const { scene } = sceneNode;
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const tracked = !isOverride && !sceneNode.modifierNode;
  const locked = tracked && scene.sceneHistoryPending;
  // NumberInput restores the accepted value on blur for prefab edits too.
  const finishEdit = () => {
    if (tracked) scene.finishPropertyEdits();
  };
  const [activeKey, setActiveKey] = React.useState<string>();

  const saveBursts = React.useCallback((rows: Burst[], grouping: 'typing' | 'discrete', previewApplied = false) => {
    if (!tracked) {
      emissions.bursts.set(rows, true);
      return;
    }
    const descriptors = PSBursts.describe(rows);
    scene.setComponentProperty(sceneNode, {
      componentType: ComponentType.ParticleSystem,
      path: ['emissions', 'bursts'],
      grouping,
      previewApplied,
      defaultValue: [],
      field: {
        get: () => emissions.bursts.toDescriptor(false) ?? [],
        replace: (saved) => {
          if (comparer.structural(descriptors, saved)) {
            emissions.bursts.replace(rows, false);
          } else {
            emissions.replaceBursts(saved);
          }
        },
      },
    }, descriptors);
  }, [emissions, scene, sceneNode, tracked]);

  React.useLayoutEffect(() => {
    if (tracked) {
      emissions.onBurstCountChange = (grouping) => saveBursts(emissions.bursts.get(), grouping, true);
      return () => { emissions.onBurstCountChange = undefined; };
    }
  }, [emissions, saveBursts, tracked]);

  const handleRateChange = (value: number) => {
    if (!emissionRate.codec.accepts(value)) return;
    if (tracked) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.ParticleSystem,
        path: ['emissions', 'rate'],
        grouping: 'typing',
        defaultValue: EMISSIONS_DEFAULTS.rate,
        field: emissions.rate,
      }, value);
    } else {
      emissions.rate.set(value, isOverride);
    }
  };

  const rows = emissions.bursts.get();
  const handleAddClick = () => {
    const burst = emissions.createBurst();
    saveBursts([...rows, burst], 'discrete');
    setActiveKey(burst.key);
  };
  const handleDeleteClick = () => {
    saveBursts(rows.filter((burst) => burst.key !== activeKey), 'discrete');
    setActiveKey(undefined);
  };

  const renderBurstField = (burst: Burst, property: typeof burstFields[number][0], label: string) => (
    <div key={property}>
      <NumberInput
        ariaLabel={label}
        value={burst[property]}
        title={burstHints[property]}
        onChange={(value) => {
          if (!burstValidators[property](value)) return;
          saveBursts(
            emissions.bursts.get().map((row) => row.key === burst.key ? { ...row, [property]: value } : row),
            'typing',
          );
        }}
        onFocus={() => setActiveKey(burst.key)}
        onEditEnd={finishEdit}
        readOnly={locked}
      />
    </div>
  );

  return (
    <>
      <Property
        label="Rate over time"
        property={emissions.rate}
        sceneNode={sceneNode}
        componentType={ComponentType.ParticleSystem}
        propertyPath="emissions.rate"
      >
        <NumberInput value={emissions.rate.get()} onChange={handleRateChange}
          onEditEnd={finishEdit} readOnly={locked} />
      </Property>
      <div className={styles.bursts}>
        <Property
          label="Bursts"
          property={emissions.bursts}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="emissions.bursts"
        />
        <div className={styles.table}>
          <div className={styles.title}>Time</div>
          <div className={styles.title}>Count</div>
          {burstFields.slice(1).map(([key, label]) => <div className={styles.title} key={key}>{label}</div>)}
          {rows.map((burst) => (
            <React.Fragment key={burst.key}>
              {renderBurstField(burst, 'time', 'Time')}
              <div onFocusCapture={() => setActiveKey(burst.key)} onPointerDownCapture={() => setActiveKey(burst.key)}>
                <PSValueInput value={burst.count} onEditEnd={finishEdit} readOnly={locked} sceneNode={sceneNode} />
              </div>
              {burstFields.slice(1).map(([key, label]) => renderBurstField(burst, key, label))}
            </React.Fragment>
          ))}
        </div>
        <Button className={styles.iconButton} aria-label="Add burst" onClick={handleAddClick} disabled={locked}>
          <PlusIcon size={12} />
        </Button>
        <Button className={styles.iconButton} aria-label="Delete selected burst" onClick={handleDeleteClick}
          disabled={locked || !rows.some(({ key }) => key === activeKey)}>
          <MinusIcon size={12} />
        </Button>
      </div>
    </>
  );
});

export default PSEmissions;
