import { ComponentType } from '../../src/Renderer/Types';
import type SceneNode from '../../src/Scene/Types/SceneNode';
import type LightProps from '../../src/Renderer/Properties/LightProps';
import { lightTarget } from '../../src/Properties/Editing';
import { inspectorField } from '../../src/Inspector/Fields/Metadata';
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
