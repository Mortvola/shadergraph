import React from 'react';
import NumberInput from '../NumberInput';
import styles from './ParticleSystem.module.scss';
import componentStyles from '../Component.module.scss'
import { observer } from 'mobx-react-lite';
import PSValueInput from './PSValueInput';
import PSColorInput from './PSColorInput';
import ShapeModule from './Shapes/ShapeModule';
import PSModule from './PSModule';
import Collision from './Collision';
import { COLLISION_DEFAULTS } from '../../Renderer/ParticleSystem/Collision';
import PSRenderer from './PSRenderer';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import Property from '../Property';
import { PARTICLE_SYSTEM_DEFAULTS, PARTICLE_VALUE_DEFAULTS, SHAPE_DEFAULTS, type SpaceType } from '../../Renderer/ParticleSystem/Types';
import PSSpaceTypeSelector from './PSSpaceTypeSelector';
import PSValue3DInput from './PSValue3DInput';
import Checkbox from '../../ShaderEditor/Controls/Checkbox';
import PSEmissions from './PSEmissions';
import { EMISSIONS_DEFAULTS } from '../../Renderer/ParticleSystem/Emissions';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';

type PropsType = {
  particleSystemProps: ParticleSystemProps,
  sceneNode: SceneNode,
}

const ParticleSystem: React.FC<PropsType> = observer(({
  particleSystemProps,
  sceneNode,
}) => {
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const trackProperties = !isOverride && !sceneNode.modifierNode;
  const readOnly = trackProperties && sceneNode.scene.sceneHistoryPending;
  const finishEdit = trackProperties ? () => sceneNode.scene.finishPropertyEdits() : undefined;

  const setNumericProperty = (property: 'duration' | 'startDelay' | 'maxPoints', value: number) => {
    const field = particleSystemProps[property];
    if (trackProperties) {
      sceneNode.scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.ParticleSystem, path: [property], field,
        grouping: 'typing', defaultValue: PARTICLE_SYSTEM_DEFAULTS[property],
      }, value);
    } else {
      field.set(value, isOverride);
    }
  };

  const handleLoopChange = (value: boolean) => {
    const field = particleSystemProps.loop;
    if (trackProperties) {
      sceneNode.scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.ParticleSystem, path: ['loop'], field,
        grouping: 'discrete', defaultValue: PARTICLE_SYSTEM_DEFAULTS.loop,
      }, value);
    } else {
      field.set(value, isOverride);
    }
  };

  const handleSpaceChange = (value: SpaceType) => {
    const field = particleSystemProps.space;
    if (trackProperties) {
      sceneNode.scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.ParticleSystem, path: ['space'], field,
        grouping: 'discrete', defaultValue: PARTICLE_SYSTEM_DEFAULTS.space,
      }, value);
    } else {
      field.set(value, isOverride);
    }
  };

  return (
    <div className={styles.particle}>
      <div className={componentStyles.properties}>
        <Property
          label="Duration"
          property={particleSystemProps.duration}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="duration"
        >
          <NumberInput
            value={particleSystemProps.duration.get()}
            onChange={(value) => setNumericProperty('duration', value)}
            onEditEnd={finishEdit}
            readOnly={readOnly}
          />
        </Property>
        <Property
          label="Start Delay"
          property={particleSystemProps.startDelay}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="startDelay"
        >
          <NumberInput
            value={particleSystemProps.startDelay.get()}
            onChange={(value) => setNumericProperty('startDelay', value)}
            onEditEnd={finishEdit}
            readOnly={readOnly}
          />
        </Property>
        <Property
          label="Loop"
          property={particleSystemProps.loop}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="loop"
        >
          <Checkbox
            value={particleSystemProps.loop.get()}
            onChange={handleLoopChange}
            disabled={readOnly}
          />
        </Property>
        <Property
          label="Max Particles"
          property={particleSystemProps.maxPoints}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="maxPoints"
        >
          <NumberInput
            value={particleSystemProps.maxPoints.get()}
            onChange={(value) => setNumericProperty('maxPoints', value)}
            onEditEnd={finishEdit}
            readOnly={readOnly}
          />
        </Property>
        <Property
          label="Lifetime"
          property={particleSystemProps.lifetime}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="lifetime"
        >
          <PSValueInput value={particleSystemProps.lifetime} historyPath={['lifetime']} historyDefault={PARTICLE_VALUE_DEFAULTS.lifetime} sceneNode={sceneNode} />
        </Property>
        <Property
          label="Start Speed"
          property={particleSystemProps.startSpeed}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="startVelocity"
        >
          <PSValueInput value={particleSystemProps.startSpeed} historyPath={['startVelocity']} sceneNode={sceneNode} />
        </Property>
        <Property
          label="Start Size"
          property={particleSystemProps.startSize}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="startSize"
        >
          <PSValue3DInput value={particleSystemProps.startSize} historyPath={['startSize']} sceneNode={sceneNode} />
        </Property>
        <Property
          label="Start Rotation"
          property={particleSystemProps.startRotation}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="startRotation"
        >
          <PSValue3DInput value={particleSystemProps.startRotation} historyPath={['startRotation']} sceneNode={sceneNode} />
        </Property>
        <Property
          label="Start Color"
          property={particleSystemProps.startColor}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="startColor"
        >
          <PSColorInput value={particleSystemProps.startColor} historyPath={['startColor']} sceneNode={sceneNode} />
        </Property>
        <Property
          label="Space"
          property={particleSystemProps.space}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="space"
        >
          <PSSpaceTypeSelector value={particleSystemProps.space.get()} onChange={handleSpaceChange} disabled={readOnly} />
        </Property>
        <Property
          label="Gravity Modifier"
          property={particleSystemProps.gravityModifier}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="gravityModifier"
        >
          <PSValueInput
            value={particleSystemProps.gravityModifier}
            historyPath={['gravityModifier']}
            historyDefault={PARTICLE_VALUE_DEFAULTS.gravityModifier}
            sceneNode={sceneNode}
          />
        </Property>
      </div>
      <PSModule title="Emissions" propertyPath="emissions" module={particleSystemProps.emissions} sceneNode={sceneNode}
        historyDefaultEnabled={EMISSIONS_DEFAULTS.enabled}>
        <PSEmissions emissions={particleSystemProps.emissions} sceneNode={sceneNode} />
      </PSModule>
      <PSModule title="Shape" propertyPath="shape" module={particleSystemProps.shape} sceneNode={sceneNode}
        historyDefaultEnabled={SHAPE_DEFAULTS.enabled}>
        <ShapeModule shape={particleSystemProps.shape} sceneNode={sceneNode} />
      </PSModule>
      <PSModule
        title="Size over lifetime"
        propertyPath="lifetimeSize"
        module={particleSystemProps.lifetimeSize}
        historyDefaultEnabled={false}
        sceneNode={sceneNode}
      >
        <Property
          label="Size"
          property={particleSystemProps.lifetimeSize.size}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="lifetimeSize.size"
        >
          <PSValue3DInput value={particleSystemProps.lifetimeSize.size} historyPath={['lifetimeSize', 'size']} sceneNode={sceneNode} />
        </Property>
      </PSModule>
      <PSModule
        title="Rotation over lifetime"
        propertyPath="lifetimeRotation"
        module={particleSystemProps.lifetimeRotation}
        historyDefaultEnabled={false}
        sceneNode={sceneNode}
      >
        <Property
          label="Angular Velocity"
          property={particleSystemProps.lifetimeRotation.angularVelocity}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="lifetimeRotation.angularVelocity"
        >
          <PSValue3DInput value={particleSystemProps.lifetimeRotation.angularVelocity} historyPath={['lifetimeRotation', 'angularVelocity']} sceneNode={sceneNode} />
        </Property>
      </PSModule>
      <PSModule
        title="Color over lifetime"
        propertyPath="lifetimeColor"
        module={particleSystemProps.lifetimeColor}
        historyDefaultEnabled={false}
        sceneNode={sceneNode}
      >
        <Property
          label="Color"
          property={particleSystemProps.lifetimeColor.color}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="lifetimeColor.color"
        >
          <PSColorInput value={particleSystemProps.lifetimeColor.color} historyPath={['lifetimeColor', 'color']} sceneNode={sceneNode} />
        </Property>
      </PSModule>
      <PSModule
        title="Velocity over lifetime"
        propertyPath="lifetimeVelocity"
        module={particleSystemProps.lifetimeVelocity}
        historyDefaultEnabled={false}
        sceneNode={sceneNode}
      >
        <Property
          label="Speed Modifier"
          property={particleSystemProps.lifetimeVelocity.speedModifier}
          sceneNode={sceneNode}
          componentType={ComponentType.ParticleSystem}
          propertyPath="lifetimeVelocity.speedModifier"
        >
          <PSValueInput value={particleSystemProps.lifetimeVelocity.speedModifier} historyPath={['lifetimeVelocity', 'speedModifier']} sceneNode={sceneNode} />
        </Property>
      </PSModule>
      <PSModule title="Collision" propertyPath="collision" module={particleSystemProps.collision} sceneNode={sceneNode}
        historyDefaultEnabled={COLLISION_DEFAULTS.enabled}>
        <Collision value={particleSystemProps.collision} sceneNode={sceneNode} />
      </PSModule>
      <PSModule title="Renderer" propertyPath="renderer" module={particleSystemProps.renderer} sceneNode={sceneNode}
        historyDefaultEnabled={PARTICLE_SYSTEM_DEFAULTS.rendererEnabled}>
        <PSRenderer value={particleSystemProps.renderer} sceneNode={sceneNode} />
      </PSModule>
    </div>
  )
})

export default ParticleSystem;
