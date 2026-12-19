import type Gpu from '../Renderer/Gpu';
import { environmentMemory } from './EnvironmentManager.ts';
import type { EnvironmentBuild } from './EnvironmentMemory.ts';

// A manual refresh has one owner and one generation. Unlike a global asset,
// its pixels cannot be reconstructed automatically after device replacement.
export default class ProbeResources<T> {
  private release?: () => void;
  private published?: T;

  get binding() { return this.published; }

  clear() {
    this.published = undefined;
    this.release?.();
    this.release = undefined;
  }

  async refresh(gpu: Gpu, bytes: number, current: () => boolean, prepare: (build: EnvironmentBuild) => Promise<T>) {
    this.clear();
    const device = gpu.device;
    const ledger = environmentMemory(device);
    const controller = new AbortController();
    const { signal } = controller;
    const scope = ledger.begin(device, signal, bytes);
    const unsubscribe = gpu.onDeviceInvalidated(() => this.clear());
    return new Promise<void>((resolve, reject) => {
      this.release = () => {
        unsubscribe();
        controller.abort();
        scope.release();
        // Queued jobs can be skipped entirely. Settle their callers immediately.
        reject(signal.reason);
      };
      const check = () => {
        if (!current()) throw new DOMException('Obsolete probe refresh', 'AbortError');
        signal.throwIfAborted();
      };
      ledger.enqueue(signal, async () => {
        try {
          check();
          const binding = await prepare(scope.build);
          check();
          scope.finish();
          this.published = binding;
          resolve();
        } catch (error) {
          if (signal.aborted) return;
          reject(error);
          this.clear();
        }
      });
    });
  }
}
