const MiB = 1024 * 1024;
export const environmentLimits = { steadyBytes: 24 * MiB, peakBytes: 64 * MiB } as const;

// Withhold one shared RG16F BRDF table per device, even for preview-first loads.
export const brdfSize = 256;
export const brdfBytes = brdfSize * brdfSize * 4;
export const cubeBudget = environmentLimits.steadyBytes - brdfBytes;

export function radianceBytes(size: number) {
  let bytes = 0;
  for (let width = size; width > 0; width >>= 1) bytes += width * width * 6 * 8;
  return bytes;
}

type Allocation = { destroy(): void };
type Lifetime = 'resident' | 'temporary';

export interface EnvironmentBuild {
  readonly device: GPUDevice;
  readonly signal: AbortSignal;
  waitForCapacity(temporaryBytes: number): Promise<void>;
  allocate<T extends Allocation>(bytes: number, lifetime: Lifetime, create: () => T): T;
}

// One ledger per GPUDevice, including allocations awaiting the last submitted work.
export class EnvironmentMemory {
  private resident = 0;
  private table = 0;
  private reserved = 0;
  private allocated = 0;
  private peak = 0;
  private readonly retiring = new Set<Promise<void>>();

  private retire(device: GPUDevice, destroy: () => void) {
    const pending = device.queue.onSubmittedWorkDone().then(destroy, destroy);
    this.retiring.add(pending);
    void pending.finally(() => this.retiring.delete(pending));
  }

  // Wait for the accounting callbacks themselves, including on device loss.
  async waitForRetirement() {
    await Promise.all(this.retiring);
  }

  get usage() {
    return { residentBytes: this.resident + this.table, allocatedBytes: this.allocated, peakBytes: this.peak };
  }

  get availableResidentBytes() {
    return cubeBudget - this.resident - this.reserved;
  }

  // The table owns the allowance withheld from cubeBudget. Charge its real
  // allocation against peak bytes until previously submitted work retires.
  allocateBrdf(device: GPUDevice, create: () => GPUTexture) {
    if (this.table) throw new Error('BRDF table already allocated.');
    if (this.allocated + brdfBytes > environmentLimits.peakBytes) throw new Error('BRDF table exceeds peak budget.');
    const texture = create();
    this.table = brdfBytes;
    this.allocated += brdfBytes;
    this.peak = Math.max(this.peak, this.allocated);
    let released = false;
    return {
      texture,
      release: () => {
        if (released) return;
        released = true;
        this.table = 0;
        const destroy = () => {
          texture.destroy();
          this.allocated -= brdfBytes;
        };
        this.retire(device, destroy);
      },
    };
  }

  // Reserve complete sets before enqueueing. Only created resources count as
  // allocations, and their bytes replace the matching reservation.
  begin(device: GPUDevice, signal: AbortSignal, reservation = 0) {
    if (!Number.isSafeInteger(reservation) || reservation < 0) throw new Error('Invalid environment reservation.');
    if (reservation > this.availableResidentBytes) {
      throw new Error('Environment exceeds the 24 MiB resident budget. Release another asset or reduce resolution.');
    }
    this.reserved += reservation;
    const unreserve = (bytes: number) => {
      reservation -= bytes;
      this.reserved -= bytes;
    };
    const resident: Allocation[] = [];
    const temporary: Allocation[] = [];
    let finished = false;
    let retainedBytes = 0;

    const allocate: EnvironmentBuild['allocate'] = (bytes, lifetime, create) => {
      signal.throwIfAborted();
      if (finished) throw new Error('Environment preparation has ended.');
      if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('Invalid environment allocation size.');
      const keep = lifetime === 'resident';
      if (keep && bytes > this.availableResidentBytes + reservation) {
        throw new Error('Environment exceeds the 24 MiB resident budget. Release another asset or reduce resolution.');
      }
      if (this.allocated + bytes > environmentLimits.peakBytes) {
        throw new Error('Environment exceeds the 64 MiB peak budget. Retry after work completes or reduce resolution.');
      }
      const resource = create();
      this.allocated += bytes;
      if (keep) {
        unreserve(Math.min(bytes, reservation));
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
      this.retire(device, destroy);
    };
    return {
      build: {
        device, signal, allocate,
        // A previous lease may still be retiring. Only delay preparation
        // when the reserved set plus scratch would exceed the peak limit.
        waitForCapacity: async (temporaryBytes: number) => {
          signal.throwIfAborted();
          if (this.allocated + reservation + temporaryBytes > environmentLimits.peakBytes) {
            await this.waitForRetirement();
            signal.throwIfAborted();
          }
        },
      },
      finish() {
        unreserve(reservation);
        finished = true;
        retire(temporary);
      },
      release: () => {
        unreserve(reservation);
        finished = true;
        retire(temporary);
        this.resident -= retainedBytes;
        retainedBytes = 0;
        retire(resident);
      },
    };
  }
}
