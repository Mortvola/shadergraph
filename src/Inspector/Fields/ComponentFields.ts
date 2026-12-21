import { meshTarget, cubeTarget } from '../../Properties/Editing';
import { ComponentType } from '../../Renderer/Types';
import { inspectorField } from './Metadata';

export const cubeFields = {
  materialId: inspectorField(ComponentType.Cube, 'materialId', { label: 'Material', control: 'select' }, cubeTarget),
  castShadows: inspectorField(ComponentType.Cube, 'castShadows', { label: 'Cast Shadows' }, cubeTarget),
};

function transformFlag(key: 'enabled' | 'static', label: string) {
  return inspectorField(ComponentType.Transform, key, { label }, (owner, path, node) => ({
    field: {
      get: () => owner[path].get(),
      get override() { return owner[path].override; },
      replace: (value, override) =>
        node.sceneObject.updateComponent(ComponentType.Transform, { [path]: value }, override),
    },
  }));
}

export const enabledField = transformFlag('enabled', 'Enabled');
export const staticField = transformFlag('static', 'Static');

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
  capRotation: inspectorField(mesh, 'geometry.capRotation', { label: 'Cap Angle (°)' }, meshTarget('capRotation')),
  capScaleU: inspectorField(mesh, 'geometry.capScaleU', { label: 'Cap Scale U' }, meshTarget('capScaleU')),
  capScaleV: inspectorField(mesh, 'geometry.capScaleV', { label: 'Cap Scale V' }, meshTarget('capScaleV')),
  capOffsetU: inspectorField(mesh, 'geometry.capOffsetU', { label: 'Cap Offset U' }, meshTarget('capOffsetU')),
  capOffsetV: inspectorField(mesh, 'geometry.capOffsetV', { label: 'Cap Offset V' }, meshTarget('capOffsetV')),
  edgeRotation: inspectorField(mesh, 'geometry.edgeRotation', { label: 'Edge Angle (°)' }, meshTarget('edgeRotation')),
  edgeScaleU: inspectorField(mesh, 'geometry.edgeScaleU', { label: 'Edge Scale U' }, meshTarget('edgeScaleU')),
  edgeScaleV: inspectorField(mesh, 'geometry.edgeScaleV', { label: 'Edge Scale V' }, meshTarget('edgeScaleV')),
  edgeOffsetU: inspectorField(mesh, 'geometry.edgeOffsetU', { label: 'Edge Offset U' }, meshTarget('edgeOffsetU')),
  edgeOffsetV: inspectorField(mesh, 'geometry.edgeOffsetV', { label: 'Edge Offset V' }, meshTarget('edgeOffsetV')),
  section: inspectorField(mesh, 'geometry.section', { label: 'Section', control: 'custom' }, meshTarget('section')),
  trimRepeats: inspectorField(mesh, 'geometry.trimRepeats', { label: 'Trim Repeats' }, meshTarget('trimRepeats')),
  outline: inspectorField(mesh, 'geometry.outline', { label: 'Outline' }, meshTarget('outline')),
  tolerance: inspectorField(mesh, 'geometry.tolerance', { label: 'Chord Tolerance (m)' }, meshTarget('tolerance')),
  profile: inspectorField(mesh, 'geometry.profile', { label: 'Profile' }, meshTarget('profile')),
  topRadius: inspectorField(mesh, 'geometry.topRadius', { label: 'Top Radius' }, meshTarget('topRadius')),
  bottomRadius: inspectorField(mesh, 'geometry.bottomRadius', { label: 'Bottom Radius' }, meshTarget('bottomRadius')),
  radius: inspectorField(mesh, 'geometry.radius', { label: 'Radius' }, meshTarget('radius')),
  radialSegments: inspectorField(mesh, 'geometry.radialSegments', {
    label: 'Radial Segments',
  }, meshTarget('radialSegments')),
  hemisphereSegments: inspectorField(mesh, 'geometry.hemisphereSegments', {
    label: 'Hemisphere Segments',
  }, meshTarget('hemisphereSegments')),
  verticalSegments: inspectorField(mesh, 'geometry.verticalSegments', {
    label: 'Vertical Segments',
  }, meshTarget('verticalSegments')),
  capTop: inspectorField(mesh, 'geometry.capTop', { label: 'Top Cap' }, meshTarget('capTop')),
  capBottom: inspectorField(mesh, 'geometry.capBottom', { label: 'Bottom Cap' }, meshTarget('capBottom')),
  width: inspectorField(mesh, 'geometry.width', { label: 'Width' }, meshTarget('width')),
  height: inspectorField(mesh, 'geometry.height', { label: 'Height' }, meshTarget('height')),
  depth: inspectorField(mesh, 'geometry.depth', { label: 'Depth' }, meshTarget('depth')),
  bevelRadius: inspectorField(mesh, 'geometry.bevelRadius', { label: 'Bevel Radius' }, meshTarget('bevelRadius')),
  bevelSegments: inspectorField(mesh, 'geometry.bevelSegments', {
    label: 'Bevel Segments',
  }, meshTarget('bevelSegments')),
  edgeMaterialId: inspectorField(mesh, 'edgeMaterialId', { label: 'Edge Material', control: 'select' }, owner => ({
    field: {
      get: () => owner.edgeMaterialId.get(),
      get override() { return owner.edgeMaterialId.override; },
      replace: (edgeMaterialId, override) => owner.applyModifications({ edgeMaterialId }, override),
    },
  })),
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
