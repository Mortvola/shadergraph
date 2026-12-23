// Compare packed words, including IDs, padding and signed zeros. The mirror
// describes queue writes, not scene revisions or the previous packing attempt.
export default class InstanceUpload {
  private target?: GPUBuffer;
  private source?: Uint32Array;
  private previous?: Uint32Array;
  private valid = 0;

  write(queue: GPUQueue, target: GPUBuffer, data: ArrayBufferLike, length: number) {
    if (this.source?.buffer !== data) this.source = new Uint32Array(data);
    const words = this.source;
    let previous = this.previous;
    if (!previous || previous.length < length) {
      // Grow with actual occupancy, not the maximum capacity of every batch.
      const capacity = Math.min(words.length, Math.max(length, (previous?.length ?? 0) * 2));
      previous = this.previous = new Uint32Array(capacity);
      this.valid = 0;
    }
    if (target !== this.target) {
      this.target = target;
      this.valid = 0;
    }

    const common = Math.min(length, this.valid);
    let start = 0;
    while (start < common && words[start] === previous[start]) start++;
    if (start === length) return;
    let end = length;
    if (common === length) {
      while (end > start && words[end - 1] === previous[end - 1]) end--;
    }
    // One call even for sparse edits. Commit only after writeBuffer succeeds.
    queue.writeBuffer(target, start * 4, words, start, end - start);
    for (let i = start; i < end; i++) previous[i] = words[i];
    this.valid = Math.max(this.valid, length);
  }
}
