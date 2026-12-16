import MaterialRuntime, { type MaterialHandle } from '../Materials/MaterialRuntime';
import { prepareEmitter } from './Emitter';
import ParticleSamplers from './Samplers';
import { PSValueType, RenderMode } from './Types';
import { particleProperties, type ParticlePatch, type ParticleValues } from '../../Properties/Particles';

type Snapshot<T> = { readonly [K in keyof T]: Snapshot<T[K]> };
type Group = Record<string, unknown>;

// Only freeze detached descriptor data. Unchanged branches are shared across
// snapshots. A curve, distribution, gradient or burst list is always atomic.
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function merge(base: Group, patch: Group, prefix = ''): Group {
  const next = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const path = prefix ? prefix + '.' + key : key;
    if (particleProperties.isGroup(path)) next[key] = merge(base[key] as Group, value as Group, path);
    else if (value === undefined) delete next[key];
    else next[key] = freeze(value);
  }
  return Object.freeze(next);
}

// Both snapshots can share detached atomic values, but a live write must
// never become part of the authored reset state.
export function patchParticleValues(base: ParticleValues, patch: ParticlePatch): ParticleValues {
  return merge(base, patch) as ParticleValues;
}

function prepareModules(values: ParticleValues) {
  return Object.freeze({
    rotationEnabled: values.lifetimeRotation.enabled,
    velocityEnabled: values.lifetimeVelocity.enabled,
    colorEnabled: values.lifetimeColor.enabled,
    sizeEnabled: values.lifetimeSize.enabled,
    collisionEnabled: values.collision.enabled,
    bounce: values.collision.bounce,
    velocityRetention: 1 - values.collision.dampen,
  });
}

function selection(renderer: ParticleValues['renderer']) {
  return renderer.mode === RenderMode.Mesh ? renderer.meshId : 'billboard' as const;
}

export type ParticleAssets = Readonly<{
  geometry: ReturnType<typeof selection>;
  materialId?: number;
}>;

export type ParticleLoadError = { kind: 'mesh' | 'material'; message: string };

const defaults = freeze(particleProperties.decode());
const defaultEmitter = prepareEmitter(defaults);
const defaultModules = prepareModules(defaults);
const defaultAssets: ParticleAssets = Object.freeze({ geometry: selection(defaults.renderer) });

// One handle per expanded emitter. The hot rate and enablement paths have no
// dependency on descriptor traversal, editing, observation or persistence.
export default class ParticleRuntime {
  private state = defaults;
  private currentEmitter = defaultEmitter;
  private currentModules = defaultModules;

  get emitter() { return this.currentEmitter; }
  get modules() { return this.currentModules; }

  private parameters?: MaterialRuntime;
  get material() { return this.parameters ??= new MaterialRuntime('ParticleSystem'); }

  private currentAssets = defaultAssets;
  private failed = false;
  onMaterialChange?: () => void;
  onLoadError?: (error?: ParticleLoadError) => void;

  get renderer(): Snapshot<ParticleValues['renderer']> { return this.state.renderer; }
  get assets() { return this.currentAssets; }

  // The request identity changes only for effective asset replacements or a retry.
  // Billboard orientation, alignment and visibility do not require a new batch.
  private syncAssets(retry = false) {
    const geometry = selection(this.state.renderer);
    const { materialId } = this.state.renderer;
    const changed = materialId !== this.currentAssets.materialId;
    if (!changed && geometry === this.currentAssets.geometry && !retry) return;
    this.currentAssets = Object.freeze({ geometry, materialId });
    if (this.failed) {
      this.failed = false;
      this.onLoadError?.();
    }
    if (changed) {
      this.parameters?.clear();
      this.onMaterialChange?.();
    }
  }

  reportFailure(error: ParticleLoadError) {
    this.failed = true;
    this.onLoadError?.(error);
  }

  retryAssets() {
    if (this.failed) this.syncAssets(true);
  }

  private prepared?: ParticleSamplers;

  get samplers() {
    return this.prepared ??= new ParticleSamplers(this.state);
  }

  private variable = false;
  private enabled: boolean;

  constructor(private rate: number, emissionsEnabled = true) {
    this.enabled = emissionsEnabled;
  }

  get emissionRate() { return this.rate; }
  set emissionRate(value: number) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('Invalid emission rate');
    this.rate = value;
    this.variable = true;
  }

  get emissionsEnabled() { return this.enabled; }
  set emissionsEnabled(value: boolean) {
    if (typeof value !== 'boolean') throw new TypeError('Expected emissions enablement flag');
    this.enabled = value;
  }

  get variableRate() { return this.variable; }

  // Blends can use a scalar without materializing settings or sampling a distribution.
  animationConstant(property: 'startSpeed' | 'lifetime' | 'gravityModifier') {
    const field = this.state[property];
    if (field.type !== undefined && field.type !== PSValueType.Constant) return undefined;
    return field.value?.[0] ?? 1;
  }

  // Materialize a new snapshot only when a direct scalar write changed it.
  get settings(): Snapshot<ParticleValues> {
    const { emissions } = this.state;
    if (emissions.rate !== this.rate || emissions.enabled !== this.enabled) {
      this.state = Object.freeze({
        ...this.state, emissions: Object.freeze({ ...emissions, rate: this.rate, enabled: this.enabled }),
      });
    }
    return this.state;
  }

  update(patch: ParticlePatch) {
    const changes = particleProperties.decodeOverrides(patch);
    if (changes.shape?.sphere?.hemisphere !== undefined || changes.shape?.hemisphere?.hemisphere !== undefined) {
      throw new TypeError('Select the emission shape with shape.type');
    }
    this.sync(changes);
    if (changes.emissions?.rate !== undefined) this.emissionRate = changes.emissions.rate;
    if (changes.emissions?.enabled !== undefined) this.emissionsEnabled = changes.emissions.enabled;
  }

  replaceBursts(bursts: ParticleValues['emissions']['bursts']) {
    this.update({ emissions: { bursts } });
  }

  setMaterial(materialId?: number) {
    if (this.renderer.materialId === materialId) return this.retryAssets();
    const field = particleProperties.fields.renderer.fields.materialId;
    this.sync({ renderer: { materialId: field.codec.decode(materialId) } });
  }

  setMesh(meshId?: number) {
    if (this.renderer.meshId === meshId) return this.retryAssets();
    const field = particleProperties.fields.renderer.fields.meshId;
    this.sync({ renderer: { meshId: field.codec.decode(meshId) } });
  }

  // Internal editor adapter. The emissions fields synchronize their own
  // scalars on assignment, including silent replacements and equal overrides.
  sync(patch: ParticlePatch) {
    this.state = patchParticleValues(this.state, patch);
    if (patch.shape || patch.duration !== undefined || patch.startDelay !== undefined
      || patch.loop !== undefined || patch.maxPoints !== undefined || patch.space !== undefined) {
      this.currentEmitter = prepareEmitter(this.state, patch.shape ? undefined : this.currentEmitter.sampleShape);
    }
    if (patch.collision
      || patch.lifetimeRotation?.enabled !== undefined || patch.lifetimeVelocity?.enabled !== undefined
      || patch.lifetimeColor?.enabled !== undefined || patch.lifetimeSize?.enabled !== undefined) {
      this.currentModules = prepareModules(this.state);
    }
    this.prepared?.update(patch);
    if (patch.renderer) this.syncAssets();
  }

  reset(rate: number) {
    this.rate = rate;
    this.variable = false;
  }

  restore(values: ParticleValues) {
    this.state = freeze(values);
    this.currentEmitter = prepareEmitter(values);
    this.currentModules = prepareModules(values);
    this.prepared = new ParticleSamplers(values);
    this.enabled = values.emissions.enabled;
    this.reset(values.emissions.rate);
    this.syncAssets();
  }
}

export type ParticleHandle = Pick<ParticleRuntime,
  'emissionRate' | 'emissionsEnabled' | 'settings' | 'update' | 'replaceBursts' | 'setMaterial' | 'setMesh'>
  & { readonly material: MaterialHandle };
