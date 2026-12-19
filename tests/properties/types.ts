import {
  sceneEnvironmentProperties, sceneEnvironmentUpdate, type SceneEnvironmentDescriptor,
} from '../../src/Properties/SceneEnvironment';
import type { SceneDescriptor, NodesResponse2 } from '../../src/Scene/Types/Types';
import type MeshRuntime from '../../src/Renderer/MeshRuntime';
import type { ParticleHandle } from '../../src/Renderer/ParticleSystem/ParticleRuntime';
import { lightProperties, meshProperties, particleProperties, playerProperties } from '../../src/Properties/Components';
import {
  codec, defineComponent, field, flag, type DescriptorOf, type ValuesOf,
} from '../../src/Properties/Schema';

const light: ValuesOf<typeof lightProperties> = lightProperties.decode();
light.lightType = 'spot';
light.color = [1, 1, 0, 1];
// @ts-expect-error Unknown enum value
light.lightType = 'area';
// @ts-expect-error Colors require four components
light.color = [1, 0, 0];
// @ts-expect-error Values are numbers
light.spotRange = 'Near';
// @ts-expect-error Definitions cannot be changed per instance
lightProperties.fields.color.animatable = false;
declare function expectEmissionId(id: 'emissionRate'): void;
expectEmissionId(particleProperties.fields.emissions.fields.rate.animation.id);
// @ts-expect-error Animation metadata requires an animatable field
field(flag, false, { animatable: false, animation: lightProperties.fields.color.animation });
// @ts-expect-error Channel labels are shared and immutable
lightProperties.fields.color.animation.labels[0] = 'X';
// @ts-expect-error Default must match the codec
field(flag, 1);

playerProperties.encodeOverrides({ autoplay: null });
playerProperties.encodeOverrides({ autoplay: 42 });
// @ts-expect-error Autoplay takes a clip ID, not a name
playerProperties.encodeOverrides({ autoplay: 'Walk' });
// @ts-expect-error Players no longer have a clip collection
playerProperties.encodeOverrides({ clips: [] });
// @ts-expect-error State machines are definition-only
playerProperties.encodeOverrides({ machine: undefined });
// @ts-expect-error Nested values are typed
particleProperties.encodeOverrides({ emissions: { rate: '2' } });

const component = defineComponent('Example', {
  date: field(codec('date', value => new Date(String(value)), (date: Date) => date.toISOString()), new Date()),
  transient: field(flag, false, { serializable: false }),
});
const values = component.decode();
const saved: DescriptorOf<typeof component> = component.encode(values);
saved.date.toUpperCase();
values.date.getTime();
// @ts-expect-error A serialized date is a string
saved.date.getTime();
// @ts-expect-error Session state is excluded
saved.transient = true;
component.encodeOverrides({ date: new Date() }).date?.toUpperCase();
component.decodeOverrides({ date: '2000-01-01' }).date?.getTime();

declare const emitter: ParticleHandle;
emitter.update({ duration: 8, shape: { cone: { angle: 25 } } });
// @ts-expect-error The snapshot is deeply readonly
emitter.settings.startColor.color[0][0] = 0;
// @ts-expect-error Nested module flags are booleans
emitter.update({ lifetimeSize: { enabled: 1 } });
// @ts-expect-error Editor synchronization is internal
emitter.reset(10);
emitter.replaceBursts([]);
emitter.setMaterial(12);
emitter.setMesh(34);
// @ts-expect-error Prepared samplers are internal to simulation and presentation
void emitter.samplers;

const tint = emitter.material.parameter('Tint');
if (tint) {
  tint.value = [1, 0, 0, 1];
  tint.reset();
  // @ts-expect-error Runtime parameters accept numeric channels only
  tint.value = 'red';
}
// @ts-expect-error Animation submission is internal to the renderer
emitter.material.setPose({});

const mesh: DescriptorOf<typeof meshProperties> = meshProperties.decode();
if (mesh.geometry.type === 'cylinder') {
  mesh.geometry.radius = 2;
  // @ts-expect-error A complete cylinder cannot contain Box fields
  mesh.geometry.width = 3;
}
meshProperties.encodeOverrides({ geometry: { width: 2 } });
const profile = meshProperties.fields.geometry.fields.profile.defaultValue;
// @ts-expect-error Profile arrays are immutable
profile.push(profile[0]);
// @ts-expect-error Profile points are immutable
profile[0].height = 1;
// @ts-expect-error Every stored point must include sharp
meshProperties.encodeOverrides({ geometry: { profile: [{ radius: 1, height: 0 }] } });
meshProperties.encodeOverrides({ geometry: { type: 'lathe', profile } });
if (mesh.geometry.type === 'lathe') {
  mesh.geometry.profile = profile;
  // @ts-expect-error Lathe radii belong to points
  mesh.geometry.radius = 1;
}
// @ts-expect-error Unsupported shape
mesh.geometry.type = 'unknown';
if (mesh.geometry.type === 'sphere') {
  mesh.geometry.verticalSegments = 12;
  // @ts-expect-error Spheres have no caps
  mesh.geometry.capTop = false;
}
if (mesh.geometry.type === 'capsule') {
  mesh.geometry.hemisphereSegments = 4;
  mesh.geometry.height = 2;
  // @ts-expect-error Capsules specify detail per end
  mesh.geometry.verticalSegments = 8;
}
// @ts-expect-error Dimensions belong under geometry
meshProperties.encodeOverrides({ width: 2 });
// @ts-expect-error Material belongs to the placement
meshProperties.encodeOverrides({ geometry: { materialId: 3 } });
declare const runtimeMesh: MeshRuntime;
if (runtimeMesh.geometry.type === 'sphere') {
  // @ts-expect-error Runtime geometry is read-only
  runtimeMesh.geometry.verticalSegments = 3;
}
meshProperties.encodeOverrides({ geometry: { type: 'cylinder', capTop: false, radius: 2, radialSegments: 32 } });
meshProperties.encodeOverrides({ geometry: { type: 'cone', topRadius: 0, bottomRadius: 1 } });
if (mesh.geometry.type === 'cone') {
  mesh.geometry.topRadius = 0.25;
  // @ts-expect-error Rim bevels belong to Box and Cylinder
  mesh.geometry.bevelRadius = 0.1;
}
// @ts-expect-error Cylinder caps are boolean
meshProperties.encodeOverrides({ geometry: { capBottom: 1 } });

const environment: SceneEnvironmentDescriptor = sceneEnvironmentProperties.decode();
const legacy: SceneDescriptor = { id: 1, rootNodeId: 2, name: 'Room' };
const savedScene: SceneDescriptor = { ...legacy, environment, environmentRevision: 0 };
declare const tree: NodesResponse2;
if (tree.environment) sceneEnvironmentProperties.encode(tree.environment);
sceneEnvironmentUpdate.encode({ environment, expectedRevision: savedScene.environmentRevision! });
// @ts-expect-error A write requires an expected scene revision
sceneEnvironmentUpdate.encode({ environment });
// @ts-expect-error Environment IDs cannot be paths
environment.assetId = 'Lighting/Room.hdr';
environment.backgroundMode = 'Environment';
environment.backgroundIntensity = 0;
// @ts-expect-error Only registered background modes are supported
environment.backgroundMode = 'Panorama';
