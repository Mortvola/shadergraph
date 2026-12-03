import React from 'react';
import type Emissions from '../../Renderer/ParticleSystem/Emissions';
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

const PSEmissions: React.FC<PropsType> = observer(({
  emissions,
  sceneNode,
}) => {
  const isOverride = !sceneNode.sceneObject.isTopLevel;

  const handleRateChange = (value: number) => {
    emissions.rate.set(value, isOverride);
  }

  const handleAddClick = () => {
    emissions.addBurst()
  }

  const handleDeleteClick = () => {
    if (activeRow !== undefined) {
      emissions.deleteBurst(activeRow)
    }
  }

  const handleTimeChange = (index: number, value: number) => {
    emissions.updateBurstTime(index, value)
  }

  const handleCyclesChange = (index: number, value: number) => {
    emissions.updateCycles(index, value)
  }

  const handleIntervalChange = (index: number, value: number) => {
    emissions.updateIntervalTime(index, value)
  }

  const [activeRow, setActiveRow] = React.useState<number>()

  const handleRowFocus = (index: number) => {
    setActiveRow(index)
  }

  const renderBurstsTable = () => (
    emissions.bursts.get().map((burst, index) => (
      <React.Fragment key={burst.key}>
        <div>
          <NumberInput
            value={burst.time}
            onChange={(value: number) => handleTimeChange(index, value)}
            onFocus={() => handleRowFocus(index)}
          />
        </div>
        <div><PSValueInput value={burst.count} onFocus={() => handleRowFocus(index)} sceneNode={sceneNode} /></div>
        <div>
          <NumberInput
            value={burst.cycles}
            onFocus={() => handleRowFocus(index)}
            onChange={(value: number) => handleCyclesChange(index, value)}
          />
        </div>
        <div>
          <NumberInput
            value={burst.interval}
            onFocus={() => handleRowFocus(index)}
            onChange={(value: number) => handleIntervalChange(index, value)}
          /></div>
        <div><NumberInput value={burst.probability} onFocus={() => handleRowFocus(index)} /></div>
      </React.Fragment>
    ))
  )

  return (
    <>
      <Property
        label="Rate over time"
        property={emissions.rate}
        sceneNode={sceneNode}
        componentType={ComponentType.ParticleSystem}
        propertyPath="emissions.rate"
      >
        <NumberInput value={emissions.rate.get()} onChange={handleRateChange} />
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
          <div className={styles.title}>Cycles</div>
          <div className={styles.title}>Interval</div>
          <div className={styles.title}>Probability</div>
          {
            renderBurstsTable()
          }
        </div>
        <Button className={styles.iconButton} onClick={handleAddClick}><PlusIcon size={12} /></Button>
        <Button className={styles.iconButton} onClick={handleDeleteClick}><MinusIcon size={12} /></Button>
      </div>
    </>
  )
})

export default PSEmissions;
