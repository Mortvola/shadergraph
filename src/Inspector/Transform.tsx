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
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const trackPosition = !isOverride && !sceneNode.modifierNode;
  const readOnly = sceneNode.scene.positionSavePending;

  const handleTranslateChange = (axis: 0 | 1 | 2, value: number) => {
    const position = vec3n.create(...transformProps.translate.get());
    position[axis] = value;
    transformProps.translate.set(position, isOverride);
  };

  const handleRotateXChange = (x: number) => {
    transformProps.rotate.set(vec3n.create(
      degToRad(x),
      transformProps.rotate.get()[1],
      transformProps.rotate.get()[2],
    ), isOverride)
  }

  const handleRotateYChange = (y: number) => {
    transformProps.rotate.set(vec3n.create(
      transformProps.rotate.get()[0],
      degToRad(y),
      transformProps.rotate.get()[2],
    ), isOverride)
  }

  const handleRotateZChange = (z: number) => {
    transformProps.rotate.set(vec3n.create(
      transformProps.rotate.get()[0],
      transformProps.rotate.get()[1],
      degToRad(z),
    ), isOverride)
  }

  const handleScaleXChange = (x: number) => {
    transformProps.scale.set(vec3n.create(
      x,
      transformProps.scale.get()[1],
      transformProps.scale.get()[2],
    ), isOverride)
  }

  const handleScaleYChange = (y: number) => {
    transformProps.scale.set(vec3n.create(
      transformProps.scale.get()[0],
      y,
      transformProps.scale.get()[2],
    ), isOverride)
  }

  const handleScaleZChange = (z: number) => {
    transformProps.scale.set(vec3n.create(
      transformProps.scale.get()[0],
      transformProps.scale.get()[1],
      z,
    ), isOverride)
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
          {([0, 1, 2] as const).map((axis) => (
            <NumberInput
              key={axis}
              value={transformProps.translate.get()[axis]}
              readOnly={trackPosition ? sceneNode.scene.positionEditPending : readOnly}
              title={trackPosition
                ? 'Position saves after a pause. Each saved change can be undone.'
                : 'Position undo is available for ordinary scene nodes.'}
              onChange={(value) => {
                if (trackPosition) {
                  sceneNode.scene.setPositionAxis(sceneNode, axis, value);
                } else {
                  handleTranslateChange(axis, value);
                }
              }}
              onEditEnd={trackPosition ? () => sceneNode.scene.finishPositionEdit() : undefined}
            />
          ))}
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
          <NumberInput value={radToDeg(transformProps.rotate.get()[0])} onChange={handleRotateXChange} readOnly={readOnly} />
          <NumberInput value={radToDeg(transformProps.rotate.get()[1])} onChange={handleRotateYChange} readOnly={readOnly} />
          <NumberInput value={radToDeg(transformProps.rotate.get()[2])} onChange={handleRotateZChange} readOnly={readOnly} />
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
          <NumberInput value={transformProps.scale.get()[0]} onChange={handleScaleXChange} readOnly={readOnly} />
          <NumberInput value={transformProps.scale.get()[1]} onChange={handleScaleYChange} readOnly={readOnly} />
          <NumberInput value={transformProps.scale.get()[2]} onChange={handleScaleZChange} readOnly={readOnly} />
        </div>
      </Property>
    </div>
  )
})

export default Transform;
