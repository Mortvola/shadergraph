import React from 'react'
import { ComponentType, type SceneObjectComponent } from '../Renderer/Types'
import { ComponentFields, PlayerInspector, useTransformPreview } from '../AnimationEditor/AnimationDock';
import Transform from './Transform'
import ParticleSystem from './ParticleSystem/ParticleSystem'
import ReflectionProbe from './ReflectionProbe';
import type ReflectionProbeProps from '../Renderer/Properties/ReflectionProbeProps';
import Camera from './Camera';
import type CameraProps from '../Renderer/Properties/CameraProps';
import LightComponent from './Light'
import Mesh from './Mesh';
import type MeshProps from '../Renderer/Properties/MeshProps';
import Cube from './Cube'
import type CubeProps from '../Renderer/Properties/CubeProps'
import type TransformProps from '../Renderer/Properties/TransformProps'
import type ParticleSystemProps from '../Renderer/ParticleSystem/ParticleSystemProps'
import type LightProps from '../Renderer/Properties/LightProps'
import type SceneNode from '../Scene/Types/SceneNode'

type PropsType = {
  componentType: ComponentType,
  component: SceneObjectComponent
  className?: string
  style?: React.CSSProperties
  sceneNode: SceneNode,
}

const Component: React.FC<PropsType> = ({
  componentType,
  component,
  sceneNode,
}) => {
  const preview = useTransformPreview();
  if (preview && (componentType === ComponentType.Light || componentType === ComponentType.Cube
    || (componentType === ComponentType.Camera && (preview.exposureEV || preview.whiteBalanceK || preview.tint))
    || componentType === ComponentType.Mesh || componentType === ComponentType.ParticleSystem)) {
    return <ComponentFields component={componentType} />;
  }

  const renderComponent = () => {
    switch (componentType) {
      case ComponentType.AnimationPlayer:
        return <PlayerInspector />;

      case ComponentType.Transform:
        return <Transform transformProps={(component as TransformProps)} sceneNode={sceneNode} />

      case ComponentType.Mesh:
        return <Mesh owner={component as MeshProps} node={sceneNode} />;

      case ComponentType.ParticleSystem:
        return <ParticleSystem particleSystemProps={(component as ParticleSystemProps)} sceneNode={sceneNode} />

      // case ComponentType.Decal:
      //   return <Decal decalItem={item.item as DecalItem} onChange={handleDecalChange} />

      case ComponentType.Cube:
        return <Cube props={component as CubeProps} sceneNode={sceneNode} />

      case ComponentType.ReflectionProbe:
        return <ReflectionProbe owner={component as ReflectionProbeProps} node={sceneNode} />;
      case ComponentType.Camera:
        return <Camera owner={component as CameraProps} node={sceneNode} />;

      case ComponentType.Light:
        return <LightComponent lightProps={component as LightProps} sceneNode={sceneNode} />
    }

    return null;
  }

  return (
    <>
      {
        renderComponent()
      }
    </>
  )
}

export default Component
