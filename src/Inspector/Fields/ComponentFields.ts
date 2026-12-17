import { boxTarget, cubeTarget } from '../../Properties/Editing';
import { ComponentType } from '../../Renderer/Types';
import { inspectorField } from './Metadata';

export const cubeFields = {
  materialId: inspectorField(ComponentType.Cube, 'materialId', { label: 'Material', control: 'select' }, cubeTarget),
  castShadows: inspectorField(ComponentType.Cube, 'castShadows', { label: 'Cast Shadows' }, cubeTarget),
};

export const enabledField = inspectorField(ComponentType.Transform, 'enabled', { label: 'Enabled' },
  ({ enabled }, _path, node) => ({
    field: {
      get: () => enabled.get(),
      get override() { return enabled.override; },
      replace: (value, override) =>
        node.sceneObject.updateComponent(ComponentType.Transform, { enabled: value }, override),
    },
  }));

const player = ComponentType.AnimationPlayer;
export const playerFields = {
  autoplay: inspectorField(player, 'autoplay', {
    label: 'Autoplay', control: 'select', visible: owner => !owner.machine.get()?.enabled || owner.autoplay.override,
  }, owner => ({
    field: owner.autoplay,
  })),
  speed: inspectorField(player, 'speed', { label: 'Speed', unit: '×' }, owner => ({ field: owner.speed })),
  machine: inspectorField(player, 'machine', { label: 'State machine', control: 'custom' },
    owner => ({ field: owner.machine })),
};

const mesh = ComponentType.Mesh;
export const meshFields = {
  width: inspectorField(mesh, 'geometry.width', { label: 'Width' }, boxTarget('width')),
  height: inspectorField(mesh, 'geometry.height', { label: 'Height' }, boxTarget('height')),
  depth: inspectorField(mesh, 'geometry.depth', { label: 'Depth' }, boxTarget('depth')),
  bevelRadius: inspectorField(mesh, 'geometry.bevelRadius', { label: 'Bevel Radius' }, boxTarget('bevelRadius')),
  bevelSegments: inspectorField(mesh, 'geometry.bevelSegments', {
    label: 'Bevel Segments', enabled: owner => owner.geometry.bevelRadius.get() > 0,
  }, boxTarget('bevelSegments')),
  materialId: inspectorField(mesh, 'materialId', { label: 'Material', control: 'select' }, owner => ({
    field: {
      get: () => owner.materialId.get(),
      get override() { return owner.materialId.override; },
      replace: (materialId, override) => owner.applyModifications({ materialId }, override),
    },
  })),
  castShadows: inspectorField(mesh, 'castShadows', { label: 'Cast Shadows' }, owner => ({
    field: {
      get: () => owner.castShadows.get(),
      get override() { return owner.castShadows.override; },
      replace: (castShadows, override) => owner.applyModifications({ castShadows }, override),
    },
  })),
};
