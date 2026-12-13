type ViewportCadence = {
  fps: number;
  medianIntervalMs: number;
  p95IntervalMs: number;
};

export type GpuTimingSample = {
  cadence: ViewportCadence | undefined;
  viewportWidth: number;
  viewportHeight: number;
  frameMs: number;
  lightingMs: number | undefined;
  pointShadows: { name: string; rebuildMs: number | undefined }[];
};

type TimestampRange = readonly [begin: number, end: number];
const frameRange: TimestampRange = [0, 1];
const sampleIntervalMs = 150;
const cadenceWindowMs = 1_000;

class GpuTimingFrame {
  queryCount = 2;
  lighting?: TimestampRange;
  readonly pointShadows: { name: string; range?: TimestampRange }[] = [];

  constructor(
    private readonly querySet: GPUQuerySet,
    private readonly viewportWidth: number,
    private readonly viewportHeight: number,
  ) {}

  private range(): TimestampRange {
    const begin = this.queryCount;
    this.queryCount += 2;
    return [begin, begin + 1];
  }

  get frameStart(): GPURenderPassTimestampWrites {
    return { querySet: this.querySet, beginningOfPassWriteIndex: frameRange[0] };
  }

  get frameEnd(): GPURenderPassTimestampWrites {
    return { querySet: this.querySet, endOfPassWriteIndex: frameRange[1] };
  }

  recordLighting(): GPURenderPassTimestampWrites {
    this.lighting = this.range();
    return {
      querySet: this.querySet,
      beginningOfPassWriteIndex: this.lighting[0],
      endOfPassWriteIndex: this.lighting[1],
    };
  }

  recordPointShadow(name: string) {
    const shadow: (typeof this.pointShadows)[number] = { name };
    this.pointShadows.push(shadow);

    // Allocate timestamps only when the cubemap cache misses.
    return () => {
      const [begin, end] = shadow.range = this.range();
      return {
        first: { querySet: this.querySet, beginningOfPassWriteIndex: begin },
        last: { querySet: this.querySet, endOfPassWriteIndex: end },
      };
    };
  }

  read(timestamps: BigUint64Array, cadence: ViewportCadence | undefined): GpuTimingSample {
    const milliseconds = ([begin, end]: TimestampRange) =>
      Math.max(0, Number(timestamps[end] - timestamps[begin]) / 1_000_000);

    return {
      cadence,
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
      frameMs: milliseconds(frameRange),
      lightingMs: this.lighting && milliseconds(this.lighting),
      pointShadows: this.pointShadows.map(({ name, range }) => ({
        name,
        rebuildMs: range && milliseconds(range),
      })),
    };
  }
}

export default class GpuTiming {
  private readonly queries: GPUQuerySet;
  private readonly resolveBuffer: GPUBuffer;
  private readonly readback: GPUBuffer;
  private pending = false;
  private disposed = false;
  private nextSample = 0;
  private readonly submissionTimes: number[] = [];

  constructor(
    device: GPUDevice,
    pointShadowSlots: number,
    private readonly onSample: (sample: GpuTimingSample | null) => void,
  ) {
    const count = 4 + 2 * pointShadowSlots;
    const size = count * BigUint64Array.BYTES_PER_ELEMENT;
    this.queries = device.createQuerySet({ label: 'Viewport GPU timing', type: 'timestamp', count });
    this.resolveBuffer = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.readback = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  }

  beginFrame(viewportWidth: number, viewportHeight: number): GpuTimingFrame | undefined {
    const now = performance.now();
    if (!this.disposed && !this.pending && now >= this.nextSample) {
      this.nextSample = now + sampleIntervalMs;
      return new GpuTimingFrame(this.queries, viewportWidth, viewportHeight);
    }
  }

  resolve(encoder: GPUCommandEncoder, frame: GpuTimingFrame) {
    encoder.resolveQuerySet(this.queries, 0, frame.queryCount, this.resolveBuffer, 0);
    encoder.copyBufferToBuffer(this.resolveBuffer, 0, this.readback, 0, frame.queryCount * BigUint64Array.BYTES_PER_ELEMENT);
  }

  recordSubmission() {
    if (this.disposed) return;

    const now = performance.now();
    const cutoff = now - cadenceWindowMs;
    while (this.submissionTimes.length && this.submissionTimes[0] < cutoff) {
      this.submissionTimes.shift();
    }
    this.submissionTimes.push(now);
  }

  private measureCadence(): ViewportCadence | undefined {
    const times = this.submissionTimes;
    const count = times.length - 1;
    if (count < 2) return;

    const elapsed = times[count] - times[0];
    if (elapsed <= 0) return;

    const intervals = times.slice(1).map((time, index) => time - times[index]);
    intervals.sort((a, b) => a - b);
    return {
      fps: count * 1_000 / elapsed,
      medianIntervalMs: intervals[Math.floor((count - 1) / 2)] / 2 + intervals[Math.floor(count / 2)] / 2,
      p95IntervalMs: intervals[Math.ceil(count * 0.95) - 1],
    };
  }

  async read(frame: GpuTimingFrame) {
    this.pending = true;
    const cadence = this.measureCadence();
    try {
      await this.readback.mapAsync(GPUMapMode.READ);
      const sample = frame.read(new BigUint64Array(this.readback.getMappedRange()), cadence);
      this.readback.unmap();
      if (!this.disposed) this.onSample(sample);
    } catch {
      if (!this.disposed) {
        this.dispose();
        this.onSample(null);
      }
    } finally {
      this.pending = false;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.queries.destroy();
    this.resolveBuffer.destroy();
    this.readback.destroy();
  }
}
