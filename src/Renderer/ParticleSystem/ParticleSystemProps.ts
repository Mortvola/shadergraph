import { comparer, computed, observable, reaction, runInAction } from 'mobx';
import { particleProperties, type ParticleValues, type ParticlePatch } from '../../Properties/Particles';
import { Property, PSBoolean, PSNumber, PSSpace } from '../Properties/Property';
import { removeUndefinedKeys } from '../Properties/Types';
import PropsBase from '../Properties/PropsBase';
import Collision from './Collision';
import LifetimeColor from './LifetimeColor';
import LifetimeSize from './LifetimeSize';
import LifetimeVelocity from './LifetimeVelocity';
import PSColor from '../Properties/PSColor';
import PSValue from '../Properties/PSValue';
import PSValue3D from '../Properties/PSValue3D';
import Renderer from './Renderer';
import Shape from './Shapes/Shape';
import {
  PARTICLE_SYSTEM_DEFAULTS, PARTICLE_VALUE_DEFAULTS, type ParticleSystemPropsDescriptor,
  RenderMode,
} from './Types';
import type { ParticleSystemPropsInterface } from './ParticleSystemPropsInterface';
import Emissions from './Emissions';
import { patchParticleValues } from './ParticleRuntime';
import LifetimeRotation from './LifetimeRotation';

type FieldPath = readonly string[];

function readField(source: unknown, path: FieldPath) {
  for (const key of path) source = (source as Record<string, unknown>)[key];
  return source;
}

function addField(patch: ParticlePatch, path: FieldPath, value: unknown) {
  let dest: Record<string, unknown> = patch;
  for (let i = 0; i < path.length - 1; i++) {
    dest = (dest[path[i]] ??= {}) as Record<string, unknown>;
  }
  // An explicit undefined clears a mesh or material selection.
  dest[path[path.length - 1]] = value;
}

class ParticleSystemProps extends PropsBase implements ParticleSystemPropsInterface {
  duration: PSNumber;

  startDelay: PSNumber;

  loop: PSBoolean;

  maxPoints: PSNumber

  emissions: Emissions

  shape: Shape;

  lifetime: PSValue;

  startSpeed: PSValue;

  startSize: PSValue3D;

  startRotation: PSValue3D;

  startColor: PSColor;

  space: PSSpace;

  lifetimeColor: LifetimeColor;

  lifetimeSize: LifetimeSize;

  lifetimeRotation: LifetimeRotation;

  lifetimeVelocity: LifetimeVelocity;

  gravityModifier: PSValue;

  collision: Collision;

  renderer: Renderer;

  private authored!: ParticleValues;

  constructor(descriptor?: ParticleSystemPropsDescriptor) {
    super();

    this.duration = new PSNumber(descriptor?.duration, PARTICLE_SYSTEM_DEFAULTS.duration);
    this.startDelay = new PSNumber(descriptor?.startDelay, PARTICLE_SYSTEM_DEFAULTS.startDelay);
    this.loop = new PSBoolean(descriptor?.loop, PARTICLE_SYSTEM_DEFAULTS.loop);
    this.emissions = new Emissions(descriptor?.emissions);
    this.maxPoints = new PSNumber(descriptor?.maxPoints, PARTICLE_SYSTEM_DEFAULTS.maxPoints);
    this.lifetime = new PSValue(descriptor?.lifetime, PARTICLE_VALUE_DEFAULTS.lifetime);
    this.shape = new Shape(descriptor?.shape);
    this.startSpeed = new PSValue(descriptor?.startSpeed, PARTICLE_VALUE_DEFAULTS.startSpeed);
    this.startSize = new PSValue3D(descriptor?.startSize);
    this.startRotation = new PSValue3D(descriptor?.startRotation);
    this.startColor = new PSColor(descriptor?.startColor);
    this.space = new PSSpace(descriptor?.space, PARTICLE_SYSTEM_DEFAULTS.space);
    this.lifetimeSize = new LifetimeSize(descriptor?.lifetimeSize);
    this.lifetimeRotation = new LifetimeRotation(descriptor?.lifetimeRotation);
    this.lifetimeVelocity = new LifetimeVelocity(descriptor?.lifetimeVelocity);
    this.lifetimeColor = new LifetimeColor(descriptor?.lifetimeColor);
    this.gravityModifier = new PSValue(descriptor?.gravityModifier, PARTICLE_VALUE_DEFAULTS.gravityModifier);
    this.collision = new Collision(descriptor?.collision);
    this.renderer = new Renderer(
      descriptor?.renderer,
      { enabled: PARTICLE_SYSTEM_DEFAULTS.rendererEnabled, mode: RenderMode.Billboard },
      this.emissions.runtime,
    );

    this.bindRuntime();
  }

  private bindRuntime() {
    // Resolve schema paths once. Scalar assignments enqueue only the affected
    // field, including replacements for history and inherited changes.
    const pending = new Map<FieldPath, unknown>();
    const revision = observable.box(0);
    const atoms: { path: FieldPath, value: { get(): unknown } }[] = [];
    for (const { path } of particleProperties.entries) {
      const field = readField(this, path) as boolean | Property<unknown> | PSValue | PSValue3D | PSColor;
      if (typeof field === 'boolean') {
        // The two shape hemisphere flags are fixed descriptor metadata.
        pending.set(path, field);
      } else if (field instanceof Property && field !== this.emissions.bursts) {
        const initial = field.get();
        if (initial !== undefined) pending.set(path, initial);
        field.onAssign = value => {
          // One wakeup per action, with the final value of each scalar.
          if (!pending.size) revision.set(revision.get() + 1);
          pending.set(path, value);
        };
      } else {
        // A popup can edit a point, gradient key or burst count in place.
        // Cache each atomic descriptor independently so only a changed
        // distribution/list is read again at the end of the MobX action.
        const value = computed(() => field.toDescriptor(false), { equals: comparer.structural });
        atoms.push({ path, value });
      }
    }

    reaction(() => ({
      revision: revision.get(),
      values: atoms.map(atom => atom.value.get()),
    }), ({ values }, previous) => {
      const patch: ParticlePatch = {};
      for (const [path, value] of pending) {
        if (!previous || !Object.is(value, readField(this.authored, path))) addField(patch, path, value);
      }
      pending.clear();
      for (let i = 0; i < values.length; i++) {
        if (!previous || values[i] !== previous.values[i]) addField(patch, atoms[i].path, values[i]);
      }
      if (!previous) {
        // The first pass visits every field. Reuse it for reset and live
        // state instead of serializing all the distributions a second time.
        this.authored = patch as ParticleValues;
        this.resetRuntime();
      } else if (Object.keys(patch).length) {
        this.authored = patchParticleValues(this.authored, patch);
        this.emissions.runtime.sync(patch);
      }
    }, { fireImmediately: true });
  }

  resetRuntime() {
    this.emissions.runtime.restore(this.authored);
  }

  applyModifications(descriptor: ParticleSystemPropsDescriptor, override: boolean, reset = false) {
    if (reset) {
      // Historical burst rows must remain editable even when the scheduler
      // skips them. Validate new runtime replacements separately on write.
      const { bursts, ...emissions } = descriptor.emissions ?? {};
      const resolved = particleProperties.decode({ ...descriptor, emissions });
      if (bursts) resolved.emissions.bursts = bursts;
      descriptor = resolved;
    }
    runInAction(() => {
      this.duration.applyModifications(descriptor.duration, override);
      this.startDelay.applyModifications(descriptor.startDelay, override);
      this.loop.applyModifications(descriptor.loop, override);
      this.emissions.update(descriptor.emissions, override, reset);
      this.maxPoints.applyModifications(descriptor.maxPoints, override);
      this.lifetime.update(descriptor.lifetime, override);
      this.shape.update(descriptor.shape, override);
      this.startSpeed.update(descriptor.startSpeed, override);
      this.startSize.update(descriptor.startSize, override);
      this.startRotation.update(descriptor.startRotation, override);
      this.startColor.update(descriptor.startColor, override);
      this.space.applyModifications(descriptor.space, override);
      this.lifetimeSize.update(descriptor.lifetimeSize, override);
      this.lifetimeRotation.update(descriptor.lifetimeRotation, override);
      this.lifetimeVelocity.update(descriptor.lifetimeVelocity, override);
      this.lifetimeColor.update(descriptor.lifetimeColor, override);
      this.gravityModifier.update(descriptor.gravityModifier, override);
      this.collision.update(descriptor.collision, override);
      this.renderer.update(descriptor.renderer, override, reset);
    });
  }

  toDescriptor(overridesOnly: boolean): ParticleSystemPropsDescriptor | undefined {
    const descriptor = {
      duration: this.duration.toDescriptor(overridesOnly),
      startDelay: this.startDelay.toDescriptor(overridesOnly),
      loop: this.loop.toDescriptor(overridesOnly),
      maxPoints: this.maxPoints.toDescriptor(overridesOnly),
      shape: this.shape.toDescriptor(overridesOnly),
      lifetime: this.lifetime.toDescriptor(overridesOnly),
      startSpeed: this.startSpeed.toDescriptor(overridesOnly),
      startSize: this.startSize.toDescriptor(overridesOnly),
      startRotation: this.startRotation.toDescriptor(overridesOnly),
      startColor: this.startColor.toDescriptor(overridesOnly),
      emissions: this.emissions.toDescriptor(overridesOnly),
      space: this.space.toDescriptor(overridesOnly),
      gravityModifier: this.gravityModifier.toDescriptor(overridesOnly),
      lifetimeSize: this.lifetimeSize.toDescriptor(overridesOnly),
      lifetimeRotation: this.lifetimeRotation.toDescriptor(overridesOnly),
      lifetimeVelocity: this.lifetimeVelocity.toDescriptor(overridesOnly),
      lifetimeColor: this.lifetimeColor.toDescriptor(overridesOnly),
      collision: this.collision.toDescriptor(overridesOnly),
      renderer: this.renderer.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }
}

export default ParticleSystemProps;
