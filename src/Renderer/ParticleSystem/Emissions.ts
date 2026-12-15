import { comparer } from 'mobx';
import { v4 as uuidv4 } from 'uuid';
import ParticleRuntime from './ParticleRuntime';
import { PSNumber } from '../Properties/Property';
import { removeUndefinedKeys } from '../Properties/Types';
import PSModule from '../Properties/PSModule';
import { type BurstDescriptor, type EmissionsDescriptor } from './Types';
import { PSBursts, type Burst } from '../Properties/PSBursts';
import PSValue from '../Properties/PSValue';

export const EMISSIONS_DEFAULTS = { enabled: true, rate: 2 } as const;

// Both ordinary edits and silent replacements (inheritance, undo, rollback)
// pass through assign. Synchronize there without subscribing to runtime writes.
class EmissionRate extends PSNumber {
  constructor(private readonly runtime: ParticleRuntime, onChange?: () => void) {
    super(runtime.emissionRate, EMISSIONS_DEFAULTS.rate, onChange);
  }

  protected override assign(value: number, override: boolean) {
    super.assign(value, override);
    this.runtime.reset(value);
  }
}

class Emissions extends PSModule {
  readonly runtime: ParticleRuntime;
  readonly rate: PSNumber;

  bursts: PSBursts;

  onBurstCountChange?: (grouping: 'typing' | 'discrete') => void;

  constructor(descriptor?: EmissionsDescriptor, onChange?: () => void) {
    super(descriptor?.enabled, EMISSIONS_DEFAULTS.enabled, onChange);
    this.runtime = new ParticleRuntime(descriptor?.rate ?? EMISSIONS_DEFAULTS.rate);
    this.rate = new EmissionRate(this.runtime, this.onChange);
    this.bursts = new PSBursts(descriptor?.bursts?.map((burst) => this.createBurst(burst)), undefined, this.onChange);
  }

  createBurst(descriptor: BurstDescriptor = {
    time: 0, count: { value: [1, 1] }, cycles: 1, interval: 1, probability: 1,
  }): Burst {
    const count = new PSValue(descriptor.count);
    let type = count.valueType;
    let points = count.curve.map((curve) => curve.points);
    count.onChange = () => {
      const discrete = type !== count.valueType || count.curve.some((curve, index) => curve.points !== points[index]);
      type = count.valueType;
      points = count.curve.map((curve) => curve.points);
      if (this.onBurstCountChange) {
        this.onBurstCountChange(discrete ? 'discrete' : 'typing');
      } else {
        this.onChange?.();
      }
    };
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
    this.bursts.replace(descriptors.map((descriptor, index) =>
      comparer.structural(packed[index], descriptor) ? current[index] : this.createBurst(descriptor)), override);
  }

  update(descriptor?: EmissionsDescriptor, override = false, reset = false) {
    if (descriptor) {
      this.enabled.applyModifications(descriptor.enabled, override);
      this.rate.applyModifications(descriptor.rate, override);
    }
    if (descriptor?.bursts || reset) {
      this.replaceBursts(descriptor?.bursts ?? [], override);
    }
  }

  toDescriptor(overridesOnly: boolean): EmissionsDescriptor | undefined {
    return removeUndefinedKeys({
      enabled: this.enabled.toDescriptor(overridesOnly),
      rate: this.rate.toDescriptor(overridesOnly),
      bursts: this.bursts.toDescriptor(overridesOnly),
    });
  }
}

export default Emissions;
