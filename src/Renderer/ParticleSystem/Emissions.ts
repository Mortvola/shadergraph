import { comparer, runInAction } from 'mobx';
import { v4 as uuidv4 } from 'uuid';
import { emissionRate, emissionsEnabled } from '../../Properties/Components';
import ParticleRuntime from './ParticleRuntime';
import { PSBoolean, PSNumber } from '../Properties/Property';
import { removeUndefinedKeys } from '../Properties/Types';
import PSModule from '../Properties/PSModule';
import { type BurstDescriptor, type EmissionsDescriptor } from './Types';
import { PSBursts, type Burst } from '../Properties/PSBursts';
import PSValue from '../Properties/PSValue';

export const EMISSIONS_DEFAULTS = {
  enabled: emissionsEnabled.defaultValue,
  rate: emissionRate.defaultValue,
} as const;

// Both ordinary edits and silent replacements (inheritance, undo, rollback)
// pass through assign. Synchronize there without subscribing to runtime writes.
class EmissionsEnabled extends PSBoolean {
  constructor(private readonly runtime: ParticleRuntime, onChange?: () => void) {
    super(runtime.emissionsEnabled, EMISSIONS_DEFAULTS.enabled, onChange);
  }

  protected override assign(value: boolean, override: boolean) {
    super.assign(emissionsEnabled.codec.decode(value), override);
    this.runtime.emissionsEnabled = value;
  }
}

class EmissionRate extends PSNumber {
  constructor(private readonly runtime: ParticleRuntime, onChange?: () => void) {
    super(runtime.emissionRate, EMISSIONS_DEFAULTS.rate, onChange);
  }

  protected override assign(value: number, override: boolean) {
    super.assign(emissionRate.codec.decode(value), override);
    this.runtime.reset(value);
  }
}

class Emissions extends PSModule {
  readonly runtime: ParticleRuntime;
  readonly rate: PSNumber;

  bursts: PSBursts;

  constructor(descriptor?: EmissionsDescriptor, onChange?: () => void) {
    const runtime = new ParticleRuntime(
      emissionRate.codec.decode(descriptor?.rate ?? EMISSIONS_DEFAULTS.rate),
      emissionsEnabled.codec.decode(descriptor?.enabled ?? EMISSIONS_DEFAULTS.enabled),
    );
    super(new EmissionsEnabled(runtime, onChange));
    this.runtime = runtime;
    this.rate = new EmissionRate(this.runtime, this.onChange);
    this.bursts = new PSBursts(descriptor?.bursts?.map((burst) => this.createBurst(burst)), undefined, this.onChange);
  }

  createBurst(descriptor: BurstDescriptor = {
    time: 0, count: { value: [1, 1] }, cycles: 1, interval: 1, probability: 1,
  }): Burst {
    const count = new PSValue(descriptor.count, undefined, this.onChange);
    return {
      key: uuidv4(), count, time: descriptor.time, cycles: descriptor.cycles,
      interval: descriptor.interval ?? 1, probability: descriptor.probability,
    };
  }

  replaceBursts(descriptors: BurstDescriptor[], override = false) {
    const current = this.bursts.get();
    const packed = PSBursts.describe(current);
    if (comparer.structural(packed, descriptors) && this.bursts.override === override) {
      return;
    }
    // During a field edit the list shape is stable. Keep the observable row
    // and its temporary key so previews and rollback never remount the input.
    runInAction(() => {
      const rows = descriptors.map((descriptor, index) => {
        if (comparer.structural(packed[index], descriptor)) return current[index];
        if (current.length !== descriptors.length) return this.createBurst(descriptor);
        const row = current[index];
        row.time = descriptor.time;
        row.cycles = descriptor.cycles;
        row.interval = descriptor.interval ?? 1;
        row.probability = descriptor.probability;
        if (!comparer.structural(packed[index].count, descriptor.count)) {
          row.count.replaceDescriptor(descriptor.count ?? {}, false);
        }
        return row;
      });
      this.bursts.replace(rows, override);
    });
  }

  update(descriptor?: EmissionsDescriptor, override = false, reset = false) {
    if (descriptor) {
      this.enabled.applyModifications(descriptor.enabled, override);
      if (descriptor.rate !== undefined) this.rate.applyModifications(descriptor.rate, override);
    }
    if (descriptor?.bursts || reset) {
      this.replaceBursts(descriptor?.bursts ?? [], override);
    }
  }

  toDescriptor(overridesOnly: boolean): EmissionsDescriptor | undefined {
    const rate = this.rate.toDescriptor(overridesOnly);
    return removeUndefinedKeys({
      enabled: this.enabled.toDescriptor(overridesOnly),
      rate: rate === undefined ? undefined : emissionRate.codec.encode(rate),
      bursts: this.bursts.toDescriptor(overridesOnly),
    });
  }
}

export default Emissions;
