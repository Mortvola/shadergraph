import { defaultSurfaceUV, surfaceUV } from '../Renderer/Drawables/Shapes/ExtrusionDefinition';
import {
  decodeSection, defaultSweepDefinition, sweepFromExtrusion, validateTrimRepeats,
} from '../Renderer/Drawables/Shapes/SweepDefinition';
import { decodeOutline, defaultOutlineDefinition } from '../Renderer/Drawables/Shapes/OutlineDefinition';
import {
  defaultLatheDefinition, freezeProfile, maxProfilePoints, validateProfile, type LatheProfile,
} from '../Renderer/Drawables/Shapes/LatheDefinition';
import { validateHemisphereSegments } from '../Renderer/Drawables/Shapes/capsule';
import { validateVerticalSegments } from '../Renderer/Drawables/Shapes/sphere';
import { validateRadialSegments } from '../Renderer/Drawables/Shapes/revolve';
import { validateBevelSegments } from '../Renderer/Drawables/Shapes/BoxDefinition';
import {
  resolveGeometry, shapeDefinition, shapes, type MeshGeometry, type MeshShape,
} from '../Renderer/Drawables/Shapes/ShapeRegistry';
import { assetReference, codec, collection, record, defineComponent, enumeration, field, flag, group, numeric, optional,
  type ValuesOf } from './Schema';

export type { MeshGeometry, MeshShape };
export const meshShapeTypes = Object.freeze(Object.keys(shapes) as [MeshShape, ...MeshShape[]]);
const box = shapes.box.defaults;
const cylinder = shapes.cylinder.defaults;
const cone = shapes.cone.defaults;
const radialSegments = codec('integer', validateRadialSegments, validateRadialSegments);
const hemisphereSegments = codec('integer', validateHemisphereSegments, validateHemisphereSegments);
const verticalSegments = codec('integer', validateVerticalSegments, validateVerticalSegments);
const dimension = numeric(Number.MIN_VALUE);
const segments = codec('integer', validateBevelSegments, validateBevelSegments);

const points = collection(record({ radius: numeric(0), height: numeric(), sharp: flag }));
function parseProfile(input: unknown): LatheProfile {
  if (!Array.isArray(input) || input.length < 2 || input.length > maxProfilePoints) {
    throw new RangeError('Expected 2 to 256 profile points.');
  }
  const profile = points.decode(input);
  validateProfile(profile);
  return freezeProfile(profile);
}
const profile = codec('collection', parseProfile, parseProfile);

const live = { scriptReadable: true, scriptWritable: true } as const;
// Leaf codecs describe editable paths. Only the selected definition supplies
// defaults and determines which paths can be present in a complete descriptor.
const schema = defineComponent('Mesh', {
  geometry: group({
    type: field(enumeration(...meshShapeTypes), box.type),
    capRotation: field(numeric(), defaultSurfaceUV.capRotation),
    capScaleU: field(dimension, defaultSurfaceUV.capScaleU),
    capScaleV: field(dimension, defaultSurfaceUV.capScaleV),
    capOffsetU: field(numeric(), defaultSurfaceUV.capOffsetU),
    capOffsetV: field(numeric(), defaultSurfaceUV.capOffsetV),
    edgeRotation: field(numeric(), defaultSurfaceUV.edgeRotation),
    edgeScaleU: field(dimension, defaultSurfaceUV.edgeScaleU),
    edgeScaleV: field(dimension, defaultSurfaceUV.edgeScaleV),
    edgeOffsetU: field(numeric(), defaultSurfaceUV.edgeOffsetU),
    edgeOffsetV: field(numeric(), defaultSurfaceUV.edgeOffsetV),
    section: field(codec('collection', decodeSection, decodeSection), defaultSweepDefinition.section),
    trimRepeats: field(codec('integer', validateTrimRepeats, validateTrimRepeats), 0),
    outline: field(codec('collection', decodeOutline, decodeOutline), defaultOutlineDefinition.outline),
    tolerance: field(dimension, defaultOutlineDefinition.tolerance),
    profile: field(profile, defaultLatheDefinition.profile),
    radius: field(dimension, cylinder.radius),
    topRadius: field(numeric(0), cone.topRadius),
    bottomRadius: field(numeric(0), cone.bottomRadius),
    radialSegments: field(radialSegments, cylinder.radialSegments),
    hemisphereSegments: field(hemisphereSegments, shapes.capsule.defaults.hemisphereSegments),
    verticalSegments: field(verticalSegments, shapes.sphere.defaults.verticalSegments),
    capTop: field(flag, cylinder.capTop),
    capBottom: field(flag, cylinder.capBottom),
    width: field(dimension, box.width),
    height: field(dimension, box.height),
    depth: field(dimension, box.depth),
    bevelRadius: field(numeric(0), box.bevelRadius),
    bevelSegments: field(segments, box.bevelSegments),
  }),
  edgeMaterialId: field(optional(assetReference('Material', { allowZero: true })), undefined),
  materialId: field(optional(assetReference('Material', { allowZero: true })), undefined, live),
  castShadows: field(flag, true, live),
});

export type GeometryFields = ValuesOf<typeof schema>['geometry'];
export type MeshSettings = Omit<ValuesOf<typeof schema>, 'geometry'> & { geometry: MeshGeometry };

export function meshDefaults(type: MeshShape = box.type) {
  return shapeDefinition(type).defaults;
}

function complete(input: unknown): MeshSettings {
  const patch = schema.decodeOverrides(input);
  const defaults = meshDefaults(patch.geometry?.type);
  const geometry = { ...defaults, ...patch.geometry, type: defaults.type } as MeshGeometry;
  resolveGeometry(geometry);
  return { castShadows: schema.fields.castShadows.defaultValue, ...patch, geometry };
}

export const meshProperties = Object.freeze({
  ...schema,
  decode(input: unknown = {}) { return complete(input); },
  encode(settings: MeshSettings) {
    // Use sparse encoding after completion so inactive parameters stay absent.
    return schema.encodeOverrides(complete(settings)) as MeshSettings;
  },
});

// Both shapes own the same authored perimeter. Converting a bevel into a
// section keeps its sampled silhouette. A free section has no unique radius.
export function replacementGeometry(current: MeshGeometry, type: MeshShape): MeshGeometry {
  if (current.type === 'extrusion' && type === 'sweep') {
    return { type, ...sweepFromExtrusion(current) };
  }
  if (current.type === 'sweep' && type === 'extrusion') {
    const { width, depth, height, tolerance, outline, capBottom, capTop } = current;
    return { ...shapes.extrusion.defaults, ...surfaceUV(current),
      width, depth, height, tolerance, outline, capBottom, capTop };
  }
  return meshProperties.decode({ geometry: { type } }).geometry;
}
