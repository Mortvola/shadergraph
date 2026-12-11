import { type BurstDescriptor } from '../ParticleSystem/Types';
import { Property } from './Property';
import type PSValue from './PSValue';

export type Burst = {
  key: string,
  time: number,
  count: PSValue,
  cycles: number,
  interval: number,
  probability: number,
};

export class PSBursts extends Property<Burst[], BurstDescriptor[]> {
  constructor(
    value?: Burst[],
    defaultValue = [],
    onChange?: () => void,
  ) {
    super(value, defaultValue, onChange)
  }

  static describe(bursts: Burst[]): BurstDescriptor[] {
    return bursts.map(({ time, count, cycles, interval, probability }) => ({
      time, count: count.toDescriptor(false), cycles, interval, probability,
    }));
  }

  toDescriptor(overridesOnly: boolean): BurstDescriptor[] | undefined {
    // Only output the descriptor if this a base property or if this is an override
    if (!overridesOnly || this.override) {
      return PSBursts.describe(this.value);
    }
  }
}
