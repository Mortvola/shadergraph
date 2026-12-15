import React from 'react';
import { TransformKeyButton, useTransformPreview } from '../AnimationEditor/AnimationDock';
import NumberInput from './NumberInput';
import type TransformProps from '../Renderer/Properties/TransformProps';
import styles from './Inspector.module.scss'
import componentStyles from './Component.module.scss';
import Property from './Property';
import { observer } from 'mobx-react-lite';
import { degToRad, radToDeg } from '../Renderer/Math';
import { vec3n } from 'wgpu-matrix';
import type SceneNode from '../Scene/Types/SceneNode';
import type { TransformChannel } from '../Scene/Types/Types';
import { ComponentType } from '../Renderer/Types';

type PropsType = {
  transformProps: TransformProps,
  sceneNode: SceneNode,
}

const Transform: React.FC<PropsType> = observer(({
  transformProps,
  sceneNode,
}) => {
  const previews = useTransformPreview();
  const { scene } = sceneNode;
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const trackTransform = isOverride
    ? sceneNode.getTopLevelModifierNode()?.modifierNode !== undefined
    : !sceneNode.modifierNode;
  const readOnly = trackTransform ? scene.sceneHistoryPending : scene.transformSavePending;

  const changeAxis = (channel: TransformChannel, axis: 0 | 1 | 2, displayed: number) => {
    const value = channel === 'rotate' ? degToRad(displayed) : displayed;
    if (trackTransform) {
      scene.setTransformAxis(sceneNode, channel, axis, value);
    } else {
      const property = transformProps[channel];
      const axes = vec3n.create(...property.get());
      axes[axis] = value;
      property.set(axes, isOverride);
    }
  };

  return (
    <div className={componentStyles.properties}>
      {([
        ['translate', 'Translate'],
        ['rotate', 'Rotate'],
        ['scale', 'Scale'],
      ] as const).map(([channel, label]) => {
        const preview = previews?.[channel];
        return (
          <Property
            key={channel}
            label={label}
            property={transformProps[channel]}
            sceneNode={sceneNode}
            componentType={ComponentType.Transform}
            propertyPath={channel}
          >
            <div className={styles.transform} data-preview={!!preview || undefined}>
              {([0, 1, 2] as const).map((axis) => {
                const value = transformProps[channel].get()[axis];
                return (
                  <NumberInput
                    key={axis}
                    {...(preview ? {
                      value: Number(preview.values[axis].toFixed(3)),
                      readOnly: preview.readOnly,
                      title: preview.readOnly ? 'Scene playback' : 'Animation preview. Edits affect the clip only.',
                      onFocus: preview.beginEdit,
                      onChange: (next: number) => preview.edit(axis, next),
                      onEditEnd: preview.endEdit,
                    } : {
                      value: channel === 'rotate' ? radToDeg(value) : value,
                      readOnly,
                      title: trackTransform ? 'Edits save after a pause. Each saved change can be undone.' : undefined,
                      onChange: (next: number) => changeAxis(channel, axis, next),
                      onEditEnd: trackTransform ? () => scene.finishPropertyEdits() : undefined,
                    })}
                    ariaLabel={label + ' ' + 'XYZ'[axis]}
                  />
                );
              })}
              {preview && <TransformKeyButton controls={preview} />}
            </div>
          </Property>
        );
      })}
    </div>
  );

})

export default Transform;
