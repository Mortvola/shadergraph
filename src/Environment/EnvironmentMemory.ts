const MiB = 1024 * 1024;
export const environmentLimits = { steadyBytes: 24 * MiB, peakBytes: 64 * MiB } as const;

type Allocation = { destroy(): void };
type Lifetime = 'resident' | 'temporary';

export interface EnvironmentBuild {
  readonly device: GPUDevice;
  readonly signal: AbortSignal;
  allocate<T extends Allocation>(bytes: number, lifetime: Lifetime, create: () => T): T;
}

// One ledger per GPUDevice, including allocations awaiting the last submitted work.
export class EnvironmentMemory {
  private resident = 0;
  private allocated = 0;
  private peak = 0;

  get usage() {
    return { residentBytes: this.resident, allocatedBytes: this.allocated, peakBytes: this.peak };
  }

  begin(device: GPUDevice, signal: AbortSignal) {
    const resident: Allocation[] = [];
    const temporary: Allocation[] = [];
    let finished = false;
    let retainedBytes = 0;

    const allocate: EnvironmentBuild['allocate'] = (bytes, lifetime, create) => {
      signal.throwIfAborted();
      if (finished) throw new Error('Environment preparation has ended.');
      if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('Invalid environment allocation size.');
      const keep = lifetime === 'resident';
      if (keep && this.resident + bytes > environmentLimits.steadyBytes) {
        throw new Error('Environment exceeds the 24 MiB resident budget. Release another asset or reduce resolution.');
      }
      if (this.allocated + bytes > environmentLimits.peakBytes) {
        throw new Error('Environment exceeds the 64 MiB peak budget. Retry after work completes or reduce resolution.');
      }
      const resource = create();
      this.allocated += bytes;
      if (keep) {
        this.resident += bytes;
        retainedBytes += bytes;
      }
      this.peak = Math.max(this.peak, this.allocated);
      (keep ? resident : temporary).push({
        destroy: () => {
          resource.destroy();
          this.allocated -= bytes;
        },
      });
      return resource;
    };

    const retire = (items: Allocation[]) => {
      if (!items.length) return;
      const pending = items.splice(0);
      const destroy = () => { for (const item of pending) item.destroy(); };
      void device.queue.onSubmittedWorkDone().then(destroy, destroy);
    };
    return {
      build: { device, signal, allocate },
      finish() {
        finished = true;
        retire(temporary);
      },
      release: () => {
        finished = true;
        retire(temporary);
        this.resident -= retainedBytes;
        retainedBytes = 0;
        retire(resident);
      },
    };
  }
}
