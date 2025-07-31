import React from 'react';
import NumberInput from './NumberInput';
import type TransformProps from '../Renderer/Properties/TransformProps';
import styles from './Inspector.module.scss'
import componentStyles from './Component.module.scss';
import Property from './Property';
import { observer } from 'mobx-react-lite';
import { degToRad, radToDeg } from '../Renderer/Math';
import { vec3n } from 'wgpu-matrix';
import type SceneNode from '../Scene/Types/SceneNode';
import { ComponentType } from '../Renderer/Types';

type PropsType = {
  transformProps: TransformProps,
  sceneNode: SceneNode,
}

const Transform: React.FC<PropsType> = observer(({
  transformProps,
  sceneNode,
}) => {
  const handleTranslateXChange = (x: number) => {
    transformProps.translate.set(vec3n.create(
      x,
      transformProps.translate.get()[1],
      transformProps.translate.get()[2],
    ), !sceneNode.isTopLevel)
  }

  const handleTranslateYChange = (y: number) => {
    transformProps.translate.set(vec3n.create(
      transformProps.translate.get()[0],
      y,
      transformProps.translate.get()[2],
    ), !sceneNode.isTopLevel)
  }

  const handleTranslateZChange = (z: number) => {
    transformProps.translate.set(vec3n.create(
      transformProps.translate.get()[0],
      transformProps.translate.get()[1],
      z,
    ), !sceneNode.isTopLevel)
  }

  const handleRotateXChange = (x: number) => {
    transformProps.rotate.set(vec3n.create(
      degToRad(x),
      transformProps.rotate.get()[1],
      transformProps.rotate.get()[2],
    ), !sceneNode.isTopLevel)
  }

  const handleRotateYChange = (y: number) => {
    transformProps.rotate.set(vec3n.create(
      transformProps.rotate.get()[0],
      degToRad(y),
      transformProps.rotate.get()[2],
    ), !sceneNode.isTopLevel)
  }

  const handleRotateZChange = (z: number) => {
    transformProps.rotate.set(vec3n.create(
      transformProps.rotate.get()[0],
      transformProps.rotate.get()[1],
      degToRad(z),
    ), !sceneNode.isTopLevel)
  }

  const handleScaleXChange = (x: number) => {
    transformProps.scale.set(vec3n.create(
      x,
      transformProps.scale.get()[1],
      transformProps.scale.get()[2],
    ), !sceneNode.isTopLevel)
  }

  const handleScaleYChange = (y: number) => {
    transformProps.scale.set(vec3n.create(
      transformProps.scale.get()[0],
      y,
      transformProps.scale.get()[2],
    ), !sceneNode.isTopLevel)
  }

  const handleScaleZChange = (z: number) => {
    transformProps.scale.set(vec3n.create(
      transformProps.scale.get()[0],
      transformProps.scale.get()[1],
      z,
    ), !sceneNode.isTopLevel)
  }

  return (
    <div className={componentStyles.properties}>
      <Property
        className={styles.transform}
        label="Translate"
        property={transformProps.translate}
        sceneNode={sceneNode}
        componentType={ComponentType.Transform}
        propertyPath="translate"
      >
        <div>
          <NumberInput value={transformProps.translate.get()[0]} onChange={handleTranslateXChange} />
          <NumberInput value={transformProps.translate.get()[1]} onChange={handleTranslateYChange} />
          <NumberInput value={transformProps.translate.get()[2]} onChange={handleTranslateZChange} />
        </div>
      </Property>

      <Property
        className={styles.transform}
        label="Rotate"
        property={transformProps.rotate}
        sceneNode={sceneNode}
        componentType={ComponentType.Transform}
        propertyPath="rotate"
      >
        <div>
          <NumberInput value={radToDeg(transformProps.rotate.get()[0])} onChange={handleRotateXChange} />
          <NumberInput value={radToDeg(transformProps.rotate.get()[1])} onChange={handleRotateYChange} />
          <NumberInput value={radToDeg(transformProps.rotate.get()[2])} onChange={handleRotateZChange} />
        </div>
      </Property>

      <Property
        className={styles.transform}
        label="Scale"
        property={transformProps.scale}
        sceneNode={sceneNode}
        componentType={ComponentType.Transform}
        propertyPath="scale"
      >
        <div>
          <NumberInput value={transformProps.scale.get()[0]} onChange={handleScaleXChange} />
          <NumberInput value={transformProps.scale.get()[1]} onChange={handleScaleYChange} />
          <NumberInput value={transformProps.scale.get()[2]} onChange={handleScaleZChange} />
        </div>
      </Property>
    </div>
  )
})

export default Transform;
