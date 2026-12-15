import type { Address, Property } from './Clip';
import type { LightPropsInterface, TransformPropsInterface } from '../Renderer/Types';
import type { ParticleSystemPropsInterface } from '../Renderer/ParticleSystem/ParticleSystemPropsInterface';
import type { SceneObjectComponents } from '../Scene/Types/Types';
import type SceneNode from '../Scene/Types/SceneNode';

// Only prefab boundaries contribute to the path. Ordinary reparenting and
// renaming inside a definition leave the binding intact.
export function descendants(root: SceneNode) {
  const entries: { node: SceneNode, address: Address, label: string }[] = [];
  function visit(node: SceneNode, instancePath: number[], parent: string) {
    const label = parent + (node.sceneObject.name.get() || 'Object');
    const address = { nodeId: node === root ? null : node.id, instancePath };
    entries.push({ node, address, label });
    for (const child of node.children) {
      visit(child, child.modifierNode ? [...instancePath, child.modifierNode.id] : instancePath, label + ' / ');
    }
  }
  visit(root, [], '');
  return entries;
}

export type Authored = Partial<Record<Property, readonly number[]>>;

// Read only supported fields. In particular, sampling a random particle range
// here would consume randomness and replace the emitter's own distribution.
export function readProperties(components: SceneObjectComponents, materials?: Authored): Authored {
  const transform = components.Transform as TransformPropsInterface | undefined;
  const light = components.Light as LightPropsInterface | undefined;
  const particles = components.ParticleSystem as ParticleSystemPropsInterface | undefined;
  const values: Authored = { ...materials };
  if (transform) {
    values.translate = Array.from(transform.translate.get());
    values.rotate = Array.from(transform.rotate.get());
    values.scale = Array.from(transform.scale.get());
    values.enabled = [Number(transform.enabled.get())];
  }
  if (components.Cube) values.cubeEnabled = [1];
  if (light) {
    values.lightEnabled = [1];
    values.intensity = [1];
    values.color = light.color.slice(0, 3);
    if (light.lightType === 'spot') {
      values.spotRange = [light.spotRange];
      values.spotInnerAngle = [light.spotInnerAngle];
      values.spotOuterAngle = [light.spotOuterAngle];
    } else if (light.lightType === 'point') {
      values.constant = [light.constant];
      values.linear = [light.linear];
      values.quadratic = [light.quadratic];
    }
  }
  if (particles) {
    values.particleEnabled = [1];
    values.emissionRate = [particles.emissions.rate.get()];
    for (const name of ['startSpeed', 'gravityModifier', 'lifetime'] as const) {
      const field = particles[name];
      if (field.valueType === 'Constant') values[name] = [field.value[0]];
    }
  }
  return values;
}
