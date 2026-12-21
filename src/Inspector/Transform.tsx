import React from 'react';
import { observer } from 'mobx-react-lite';
import { staticField } from './Fields/ComponentFields';
import { useFieldControl } from './Fields/Controls';
import { bindInspectorField } from './Fields/Binding';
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

const StaticSetting = observer(({ transformProps, sceneNode }: PropsType) => {
  const { field, id, label } = useFieldControl({ node: sceneNode, owner: transformProps, spec: staticField });
  const fixed = field.value;

  function applyToDescendants() {
    if (field.readOnly) return;
    const pending = [...sceneNode.children];
    for (const child of pending) {
      pending.push(...child.children);
      const owner = child.sceneObject.components.Transform as TransformProps | undefined;
      if (!owner || owner.static.get() === fixed) continue;
      bindInspectorField(child, staticField, owner).set(fixed);
    }
  }

  return <>
    {label}
    <div className={styles.staticSetting}>
      <input id={id} aria-label="Static" type="checkbox" checked={fixed} disabled={field.readOnly}
        title="Mark this object as fixed. Runtime movement of this object or an ancestor suspends static optimizations."
        onChange={event => field.set(event.target.checked)} />
      {sceneNode.children.length > 0 && <button type="button" disabled={field.readOnly}
        title="Copy this setting to editable descendants. Undo each changed object separately."
        onClick={applyToDescendants}>Apply to descendants</button>}
    </div>
  </>;
});

const Transform: React.FC<PropsType> = ({ transformProps, sceneNode }) => {
  const previews = useTransformPreview();
  return (
    <div className={componentStyles.properties}>
      <StaticSetting transformProps={transformProps} sceneNode={sceneNode} />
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
