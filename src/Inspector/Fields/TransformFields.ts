import { degToRad, radToDeg } from '../../Renderer/Math';
import type TransformProps from '../../Renderer/Properties/TransformProps';
import { ComponentType } from '../../Renderer/Types';
import type SceneNode from '../../Scene/Types/SceneNode';
import type { TransformChannel } from '../../Scene/Types/Types';
import { inspectorField, type Presentation } from './Metadata';

function transformField(channel: TransformChannel, presentation: Presentation<TransformProps>) {
  const spec = inspectorField(ComponentType.Transform, channel, {
    tooltip: 'Edits save after a pause. Each saved change can be undone.',
    ...presentation,
  }, (owner, path, node) => ({
    field: {
      get: () => owner[path].get(),
      get override() { return owner[path].override; },
      replace: (value, override) =>
        node.sceneObject.updateComponent(ComponentType.Transform, { [path]: value }, override),
    },
  }));

  // The channel owns the override. Only the edited axis belongs to the typing group.
  return {
    ...spec,
    previewPrecision: 3,
    setAxis: (node: SceneNode, axis: 0 | 1 | 2, value: number) =>
      node.scene.setTransformAxis(node, channel, axis, value),
    finishAxis: (node: SceneNode, axis: 0 | 1 | 2) => node.scene.finishTransformAxis(node, channel, axis),
  };
}

export const transformFields = [
  transformField('translate', { label: 'Translate', unit: 'scene units' }),
  transformField('rotate', {
    label: 'Rotate', unit: '°', conversion: { toDisplay: radToDeg, fromDisplay: degToRad },
  }),
  transformField('scale', { label: 'Scale', unit: '×' }),
];
