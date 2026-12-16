import { cubeTarget } from '../../Properties/Editing';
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
  clips: inspectorField(player, 'clips', { label: 'Clips', control: 'custom' }, owner => ({ field: owner.clips })),
  autoplay: inspectorField(player, 'autoplay', {
    label: 'Autoplay', control: 'select', visible: owner => !owner.machine.get()?.enabled || owner.autoplay.override,
  }, owner => ({
    field: owner.autoplay,
    validate: value => value === null || owner.clips.get().some(entry => entry.alias === value),
  })),
  speed: inspectorField(player, 'speed', { label: 'Speed', unit: '×' }, owner => ({ field: owner.speed })),
  machine: inspectorField(player, 'machine', { label: 'State machine', control: 'custom' },
    owner => ({ field: owner.machine })),
};
