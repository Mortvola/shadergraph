import React from 'react';
import { TransformKeyButton, useTransformPreview } from '../AnimationEditor/AnimationDock';
import type TransformProps from '../Renderer/Properties/TransformProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { transformFields } from './Fields/TransformFields';
import { Vector3Field } from './Fields/Vector3Field';
import styles from './Inspector.module.scss';
import componentStyles from './Component.module.scss';

type PropsType = {
  transformProps: TransformProps,
  sceneNode: SceneNode,
}

const Transform: React.FC<PropsType> = ({ transformProps, sceneNode }) => {
  const previews = useTransformPreview();
  return (
    <div className={componentStyles.properties}>
      {transformFields.map(spec => {
        const preview = previews?.[spec.propertyPath];
        return <Vector3Field key={spec.propertyPath} node={sceneNode} owner={transformProps} spec={spec}
          className={styles.transform} preview={preview}>
          {preview && <TransformKeyButton controls={preview} />}
        </Vector3Field>;
      })}
    </div>
  );
};

export default Transform;
