import type Gpu from '../Renderer/Gpu';
import { EnvironmentMemory, cubeBudget, type EnvironmentBuild } from './EnvironmentMemory.ts';

export interface EnvironmentRequest {
  readonly id: number;
  readonly revision: number;
  readonly filterVersion: number;
  readonly resolution: number;
}

export type EnvironmentState<T> =
  | { status: 'waiting' | 'loading' | 'released' }
  | { status: 'ready'; resource: T }
  | { status: 'error'; error: Error };

export interface EnvironmentLease<T> {
  readonly state: EnvironmentState<T>;
  retry(): void;
  release(): void;
}

type Prepare<T> = (request: EnvironmentRequest, build: EnvironmentBuild) => Promise<T>;
type Job = { controller: AbortController; scope: ReturnType<EnvironmentMemory['begin']> };
type Entry<T> = {
  request: EnvironmentRequest;
  state: EnvironmentState<T>;
  owners: Set<() => void>;
  job?: Job;
  automaticOwners: number;
};

// Serialize live preparations across managers on a device. An aborted producer
// cannot allocate again and must not block a subsequent request while unwinding.
class DeviceResources extends EnvironmentMemory {
  private tail = Promise.resolve();

  enqueue(signal: AbortSignal, prepare: () => Promise<void>) {
    this.tail = this.tail.then(() => {
      if (signal.aborted) return;
      return new Promise<void>(resolve => {
        const cancel = () => resolve();
        signal.addEventListener('abort', cancel, { once: true });
        void prepare().finally(() => {
          signal.removeEventListener('abort', cancel);
          resolve();
        });
      });
    });
  }
}

const devices = new WeakMap<GPUDevice, DeviceResources>();

export function environmentMemory(device: GPUDevice) {
  let ledger = devices.get(device);
  if (!ledger) {
    ledger = new DeviceResources();
    devices.set(device, ledger);
  }
  return ledger;
}

// Consumers retain a lease through device loss. Releasing the last lease
// immediately detaches the entry, even if a slow producer ignores cancellation.
export default class EnvironmentManager<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private unsubscribe?: () => void;

  private readonly gpu: Gpu;
  private readonly prepare: Prepare<T>;

  private readonly residentBytes: (resolution: number) => number;

  constructor(gpu: Gpu, prepare: Prepare<T>, residentBytes: (resolution: number) => number = () => 0) {
    this.residentBytes = residentBytes;
    this.gpu = gpu;
    this.prepare = prepare;
    this.unsubscribe = gpu.onDeviceChanged(() => {
      const entries = [...this.entries.values()];
      for (const entry of entries) this.cancel(entry);
      for (const entry of entries) if (entry.owners.size) this.start(entry);
    });
  }

  get usage() {
    return this.gpu.d ? environmentMemory(this.gpu.d).usage : null;
  }

  private availableBytes() {
    if (this.gpu.d) return environmentMemory(this.gpu.d).availableResidentBytes;
    // Requests can arrive before device creation. Plan in acquisition order.
    let bytes: number = cubeBudget;
    for (const { request } of this.entries.values()) {
      const size = this.residentBytes(request.resolution);
      if (size <= bytes) bytes -= size;
    }
    return bytes;
  }

  acquire(request: EnvironmentRequest, changed: () => void, fallback?: number): EnvironmentLease<T> {
    if (!this.unsubscribe) throw new Error('Environment manager is disposed.');
    const { id, revision, filterVersion } = request;
    let resolution = request.resolution;
    if (![id, revision, filterVersion, resolution].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new Error('Invalid environment request.');
    }
    const prefix = [id, revision, filterVersion].join('/') + '/';
    if (fallback !== undefined && fallback < resolution) {
      const reduced = this.entries.get(prefix + fallback);
      const full = this.entries.get(prefix + resolution);
      // Keep automatic consumers together even if another owner has since
      // released enough memory to fit the preferred resolution.
      if (reduced?.automaticOwners || ((!full || full.state.status === 'error') &&
        this.residentBytes(resolution) > this.availableBytes())) resolution = fallback;
    }
    const key = prefix + resolution;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { request: Object.freeze({ id, revision, filterVersion, resolution }),
        state: { status: 'waiting' }, owners: new Set(), automaticOwners: 0 };
      this.entries.set(key, entry);
      this.start(entry);
    }
    // Independent ownership even when two callers use the same callback.
    const notify = () => changed();
    entry.owners.add(notify);
    if (fallback !== undefined) entry.automaticOwners++;
    return {
      get state(): EnvironmentState<T> {
        return entry.owners.has(notify) ? entry.state : { status: 'released' };
      },
      retry: () => {
        if (entry.owners.has(notify) && entry.state.status === 'error') this.start(entry);
      },
      release: () => {
        if (!entry.owners.delete(notify)) return;
        if (fallback !== undefined) entry.automaticOwners--;
        if (entry.owners.size) return;
        this.entries.delete(key);
        this.cancel(entry);
      },
    };
  }

  dispose() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    for (const entry of this.entries.values()) {
      entry.owners.clear();
      this.cancel(entry);
    }
    this.entries.clear();
  }

  private cancel(entry: Entry<T>) {
    const job = entry.job;
    entry.job = undefined;
    entry.state = { status: 'waiting' };
    job?.controller.abort();
    job?.scope.release();
  }

  private notify(entry: Entry<T>) {
    for (const owner of [...entry.owners]) {
      if (!entry.owners.has(owner)) continue;
      try {
        owner();
      } catch (error) {
        // A broken preview must not prevent other consumers from recovering.
        console.error('Environment change callback failed', error);
      }
    }
  }

  private start(entry: Entry<T>) {
    const device = this.gpu.d;
    if (device) {
      const controller = new AbortController();
      const resources = environmentMemory(device);
      let scope: Job['scope'];
      try {
        scope = resources.begin(device, controller.signal, this.residentBytes(entry.request.resolution));
      } catch (cause) {
        entry.state = { status: 'error', error: cause instanceof Error ? cause : new Error(String(cause)) };
        this.notify(entry);
        return;
      }
      const job = { controller, scope };
      entry.job = job;
      entry.state = { status: 'loading' };
      // Serialize expensive source reads, decoding and preparation. The job
      // identity guards both late success and late failure after replacement.
      resources.enqueue(controller.signal, async () => {
        if (entry.job !== job) return;
        try {
          const resource = await this.prepare(entry.request, scope.build);
          if (entry.job !== job) return;
          scope.finish();
          entry.state = { status: 'ready', resource };
        } catch (cause) {
          if (entry.job !== job) return;
          this.cancel(entry);
          entry.state = { status: 'error', error: cause instanceof Error ? cause : new Error(String(cause)) };
        }
        this.notify(entry);
      });
    }
    this.notify(entry);
  }
}
