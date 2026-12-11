import React from 'react';
import { observer } from 'mobx-react-lite';
import NumberInput from '../NumberInput';
import { COLLISION_DEFAULTS, type default as CollisionData } from '../../Renderer/ParticleSystem/Collision';
import Property from '../Property';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';

type PropsType = {
  value: CollisionData,
  sceneNode: SceneNode,
}

const fields = [
  ['bounce', 'Bounce'],
  ['dampen', 'Dampen'],
] as const;

const Collision: React.FC<PropsType> = observer(({ value, sceneNode }) => {
  const { scene } = sceneNode;
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const tracked = !isOverride && !sceneNode.modifierNode;
  const finishEdit = tracked ? () => scene.finishPropertyEdits() : undefined;

  return (
    <>
      {fields.map(([key, label]) => {
        const field = value[key];
        return (
          <Property
            key={key}
            label={label}
            property={field}
            sceneNode={sceneNode}
            componentType={ComponentType.ParticleSystem}
            propertyPath={`collision.${key}`}
          >
            <NumberInput
              ariaLabel={label}
              value={field.get()}
              onChange={(next) => {
                if (tracked) {
                  scene.setComponentProperty(sceneNode, {
                    componentType: ComponentType.ParticleSystem,
                    path: ['collision', key],
                    grouping: 'typing',
                    field,
                    defaultValue: COLLISION_DEFAULTS[key],
                  }, next);
                } else {
                  field.set(next, isOverride);
                }
              }}
              onEditEnd={finishEdit}
              readOnly={tracked && scene.sceneHistoryPending}
            />
          </Property>
        );
      })}
    </>
  );
});

export default Collision;
