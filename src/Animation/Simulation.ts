// The simulation clock uses integer ticks. Display time and clip sampling can
// still be fractional between ticks without advancing the simulation twice.
export const tickRate = 60;

export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return Object.assign(() => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }, { seed: state });
}

export class Simulation {
  private tick = -1;
  private revision = 0;

  invalidate() {
    this.tick = -1;
    this.revision++;
  }

  async advance(seconds: number, reset: () => void, step: (seconds: number, delta: number) => Promise<void>) {
    const end = Math.floor((seconds + 0.0000005) * tickRate);
    if (end < this.tick) this.invalidate();
    if (this.tick < 0) reset();
    const revision = this.revision;
    // Long seeks yield to rendering and user input between batches.
    const limit = Math.min(end, this.tick + 120);
    while (this.tick < limit) {
      const next = this.tick + 1;
      await step(next / tickRate, next === 0 ? 0 : 1 / tickRate);
      if (revision !== this.revision) return false;
      this.tick = next;
    }
    return this.tick === end;
  }
}
