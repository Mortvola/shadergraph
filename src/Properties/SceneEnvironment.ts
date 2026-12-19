import {
  assetReference, codec, defineComponent, enumeration, field, nullable, numeric, record,
  type DescriptorOf, type ValuesOf,
} from './Schema.ts';

const authored = { overridable: false, scriptReadable: true } as const;
const live = { ...authored, scriptWritable: true } as const;
const maxFloat = 3.4028234663852886e38;

// Scene-owned properties use the shared schema without registering a node component.
export const sceneEnvironmentProperties = defineComponent('SceneEnvironment', {
  assetId: field(nullable(assetReference('Environment')), null, authored),
  intensity: field(numeric(0, maxFloat), 1, live),
  // Yaw around world +Y, in radians. Only the Inspector displays degrees.
  rotation: field(numeric(), 0, live),
  backgroundMode: field(enumeration('Default', 'Environment'), 'Default', authored),
  backgroundIntensity: field(numeric(0, maxFloat), 1, live),
});

export type SceneEnvironment = ValuesOf<typeof sceneEnvironmentProperties>;
export type EnvironmentNumericField = 'intensity' | 'rotation' | 'backgroundIntensity';
export type SceneEnvironmentDescriptor = DescriptorOf<typeof sceneEnvironmentProperties>;

// Persistence requires a complete snapshot. Missing fields must never silently
// reset other controls during an edit, undo or redo.
const { assetId, intensity, rotation, backgroundMode, backgroundIntensity } = sceneEnvironmentProperties.fields;
const snapshot = record({
  assetId: assetId.codec, intensity: intensity.codec, rotation: rotation.codec, backgroundMode: backgroundMode.codec,
  backgroundIntensity: backgroundIntensity.codec,
});

function revision(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError('Invalid scene environment revision');
  }
  return value;
}

const revisionCodec = codec('revision', revision, revision);
export const sceneEnvironmentState = record({ environment: snapshot, environmentRevision: revisionCodec });
export const sceneEnvironmentUpdate = record({ environment: snapshot, expectedRevision: revisionCodec });
export type SceneEnvironmentState = ValuesOf<typeof sceneEnvironmentState>;
export type SceneEnvironmentUpdate = DescriptorOf<typeof sceneEnvironmentUpdate>;

// Read only the scene-owned fields from a scene or tree response. Legacy scenes
// omit both. An incomplete response must not turn a saved reference into null.
export function readSceneEnvironment(
  source: Partial<SceneEnvironmentState>, fallback?: Partial<SceneEnvironmentState>,
): SceneEnvironmentState {
  const { environment, environmentRevision } = source;
  if (environment === undefined && environmentRevision === undefined) {
    if (fallback) return readSceneEnvironment(fallback);
    return { environment: sceneEnvironmentProperties.decode(), environmentRevision: 0 };
  }
  // R2.2–R2.4 stored exactly four fields. Upgrade reads only, keeping
  // update snapshots strict so a partial edit cannot reset saved brightness.
  if (environment?.backgroundMode === 'Default' && !Object.hasOwn(environment, 'backgroundIntensity')) {
    return sceneEnvironmentState.decode({
      environment: { ...environment, backgroundIntensity: 1 }, environmentRevision,
    });
  }
  return sceneEnvironmentState.decode({ environment, environmentRevision });
}
