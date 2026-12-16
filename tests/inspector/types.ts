import { particleFields, particleModules } from '../../src/Inspector/Fields/ParticleFields';
import type ParticleSystemProps from '../../src/Renderer/ParticleSystem/ParticleSystemProps';
import { ComponentType } from '../../src/Renderer/Types';
import type SceneNode from '../../src/Scene/Types/SceneNode';
import type LightProps from '../../src/Renderer/Properties/LightProps';
import { lightTarget } from '../../src/Properties/Editing';
import { batchChange, batchRemoveOverride, inspectorField } from '../../src/Inspector/Fields/Metadata';
import { lightFields } from '../../src/Inspector/Fields/LightFields';
import { bindInspectorField } from '../../src/Inspector/Fields/Binding';

declare const node: SceneNode;
declare const light: LightProps;
const type = bindInspectorField(node, lightFields.lightType, light);
type.set('point');
type.set(lightFields.lightType.definition.codec.options[0]);
const range = bindInspectorField(node, lightFields.spotRange, light);
range.preview(lightFields.spotRange.definition.codec.min);
// @ts-expect-error Unknown enum value
type.set('area');
// @ts-expect-error A preview must accept the same type as its field
range.preview(false);
// @ts-expect-error Component and owner must agree
bindInspectorField(node, lightFields.linear, {});
// @ts-expect-error Unknown field path
inspectorField(ComponentType.Light, 'colour', { label: 'Color' }, lightTarget);
// @ts-expect-error Cannot address a channel of an atomic color
inspectorField(ComponentType.Light, 'color.r', { label: 'Red' }, lightTarget);
// @ts-expect-error Boolean adapter cannot write a number
inspectorField(ComponentType.Light, 'linear', { label: 'Linear' }, owner => lightTarget(owner, 'castShadows'));

inspectorField(ComponentType.ParticleSystem, 'emissions.rate', { label: 'Rate' }, owner => ({
  field: owner.emissions.rate,
}));
// @ts-expect-error A group is not a writable leaf
inspectorField(ComponentType.ParticleSystem, 'emissions', { label: 'Emissions' }, () => { throw new Error(); });

declare const particles: ParticleSystemProps;
const rate = particleFields.rate.target(particles, node);
const enabled = particleModules.emissions.target(particles, node);
node.scene.setComponentProperties<number | boolean>(node, ComponentType.ParticleSystem, [
  batchChange(rate, 0), batchRemoveOverride(enabled),
]);
node.scene.setComponentProperties(node, ComponentType.ParticleSystem, [
  // @ts-expect-error Removal cannot supply an assignment value
  { ...batchRemoveOverride(rate), value: 2 },
]);
const lifetime = bindInspectorField(node, particleFields.lifetime, particles);
const size = bindInspectorField(node, particleFields.size, particles);
const color = bindInspectorField(node, particleFields.startColor, particles);
const bursts = bindInspectorField(node, particleFields.bursts, particles);
lifetime.set({ value: [1, 2] });
size.preview({ ...size.value, separateAxes: true });
color.set({ ...color.value, gradients: color.value.gradients });
bursts.set([{ time: 0, count: lifetime.value, cycles: 1, probability: 1 }]);
// @ts-expect-error A scalar range must have two bounds
lifetime.set({ value: [1] });
// @ts-expect-error A scalar distribution cannot replace an axis descriptor
size.set(lifetime.value);
// @ts-expect-error A gradient is part of the color descriptor
color.preview(color.value.gradients[0]);
// @ts-expect-error Burst rows are edited as one atomic list
bursts.set(bursts.value[0]);
// @ts-expect-error The nested count is not an independent schema field
inspectorField(ComponentType.ParticleSystem, 'emissions.bursts.count', { label: 'Count' }, () => { throw Error(); });
