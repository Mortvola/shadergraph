import { comparer } from 'mobx';
import type AnimationPlayer from '../../Animation/AnimationPlayer';
import type { PlayerDescriptor } from '../../Animation/AnimationPlayer';
import type SceneNode from '../../Scene/Types/SceneNode';
import type { ComponentPropertyInput } from '../../Scene/Types/Types';
import { cubeTarget } from '../../Properties/Editing';
import { ComponentType } from '../../Renderer/Types';
import { batchChange, batchRemoveOverride, inspectorField } from './Metadata';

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

export function assignPlayerClips(node: SceneNode, owner: AnimationPlayer, clips: PlayerDescriptor['clips']) {
  const before = owner.clips.get();
  if (node.sceneObject.components[player] !== owner || comparer.structural(before, clips)) return;

  const edits: ComponentPropertyInput<typeof clips | string | null>[] = [
    batchChange(playerFields.clips.target(owner, node), clips),
  ];
  const placement = !node.sceneObject.isTopLevel || !!node.modifierNode;
  const alias = owner.autoplay.get();
  // An unavailable inherited alias stays inherited. Only a local selection
  // needs to be removed when its clip disappears.
  if (alias !== null && (!placement || owner.autoplay.override) && !clips.some(entry => entry.alias === alias)) {
    const target = playerFields.autoplay.target(owner, node);
    edits.push(placement ? batchRemoveOverride(target) : batchChange(target, null));
  }
  node.scene.setComponentProperties(node, player, edits);
  if (owner.clips.get() !== before) owner.previewClipId = undefined;
}
