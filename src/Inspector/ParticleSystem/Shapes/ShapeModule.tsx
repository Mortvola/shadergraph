import React from 'react';
import { observer } from 'mobx-react-lite';
import ShapeTypeSelector from './ShapeTypeSelector';
import type Shape from '../../../Renderer/ParticleSystem/Shapes/Shape';
import { SHAPE_DEFAULTS, ShapeType } from '../../../Renderer/ParticleSystem/Types';
import type { PSNumber } from '../../../Renderer/Properties/Property';
import NumberInput from '../../NumberInput';
import Property from '../../Property';
import type SceneNode from '../../../Scene/Types/SceneNode';
import { ComponentType } from '../../../Renderer/Types';

type PropsType = {
  shape: Shape,
  sceneNode: SceneNode,
}

const ShapeModule: React.FC<PropsType> = observer(({ shape, sceneNode }) => {
  const { scene } = sceneNode;
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const tracked = !isOverride && !sceneNode.modifierNode;
  const locked = tracked && scene.sceneHistoryPending;
  const finishEdit = tracked ? () => scene.finishPropertyEdits() : undefined;

  const handleShapeTypeChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    const type = event.target.value as ShapeType;
    if (tracked) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.ParticleSystem, path: ['shape', 'type'],
        grouping: 'discrete', field: shape.type, defaultValue: SHAPE_DEFAULTS.type,
      }, type);
    } else {
      shape.type.set(type, isOverride);
    }
  };

  const parameter = (label: string, path: string[], field: PSNumber, defaultValue: number) => (
    <React.Fragment key={path.join('.')}>
      <label>{label}:</label>
      <NumberInput
        ariaLabel={label}
        value={field.get()}
        onChange={(value) => {
          if (tracked) {
            scene.setComponentProperty(sceneNode, {
              componentType: ComponentType.ParticleSystem, path: ['shape', ...path],
              grouping: 'typing', field, defaultValue,
            }, value);
          } else {
            field.set(value, isOverride);
          }
        }}
        onEditEnd={finishEdit}
        readOnly={locked}
      />
    </React.Fragment>
  );

  const type = shape.type.get();
  return (
    <>
      <Property
        label="Shape"
        property={shape.type}
        sceneNode={sceneNode}
        componentType={ComponentType.ParticleSystem}
        propertyPath="shape.type"
      >
        <ShapeTypeSelector value={type} onChange={handleShapeTypeChange} disabled={locked} />
      </Property>
      {type === ShapeType.Cone && (
        <>
          {parameter('Angle', ['cone', 'angle'], shape.cone.angle, SHAPE_DEFAULTS.cone.angle)}
          {parameter('Radius', ['cone', 'originRadius'], shape.cone.originRadius, SHAPE_DEFAULTS.cone.originRadius)}
        </>
      )}
      {type === ShapeType.Sphere && parameter('Radius', ['sphere', 'radius'], shape.sphere.radius, SHAPE_DEFAULTS.sphereRadius)}
      {type === ShapeType.Hemisphere
        && parameter('Radius', ['hemisphere', 'radius'], shape.hemisphere.radius, SHAPE_DEFAULTS.sphereRadius)}
    </>
  );
});

export default ShapeModule;
