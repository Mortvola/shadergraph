class Gpu {
  private current: GPUDevice | null = null;
  private readonly invalidations = new Set<(device: GPUDevice) => void>();

  private readonly changes = new Set<() => void>();

  // Includes initial acquisition and recovery from a period without a device.
  onDeviceChanged(listener: () => void) {
    this.changes.add(listener);
    return () => this.changes.delete(listener);
  }

  onDeviceInvalidated(listener: (device: GPUDevice) => void) {
    this.invalidations.add(listener);
    return () => this.invalidations.delete(listener);
  }

  get d() { return this.current; }

  set d(device: GPUDevice | null) {
    if (device === this.current) return;
    const previous = this.current;
    this.current = device;
    if (previous) {
      this.devicePromise = null;
      this.adpapterPromise = null;
      for (const invalidate of this.invalidations) invalidate(previous);
    }
    for (const changed of this.changes) changed();
    if (device) {
      void device.lost.then(() => {
        if (this.current === device) this.d = null;
      });
    }
  }

  get device(): GPUDevice {
    if (!this.d) {
      throw new Error('device not set')
    }

    return this.d;
  }

  adpapterPromise: Promise<GPUAdapter | null> | null = null;

  devicePromise: Promise<GPUDevice> | null = null;

  async ready(): Promise<boolean> {
    if (this.d) {
      return true;
    }

    if (navigator.gpu) {
      if (!this.adpapterPromise) {
        this.adpapterPromise = navigator.gpu.requestAdapter();
      }

      const adapter = await this.adpapterPromise

      if (adapter) {
        if (!this.devicePromise) {
          this.devicePromise = adapter.requestDevice({
            requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
          });
        }

        this.d = await this.devicePromise

        return this.d !== null;
      }
    }

    return false;
  }
}

export const gpu = new Gpu();

export default Gpu;
