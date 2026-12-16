/* global window, performance */
export function install(workloads, verify = () => {}) {
  let step;
  window.bench = {
    names: Object.keys(workloads),
    async setup(name) {
      const start = performance.now();
      step = await workloads[name]();
      return performance.now() - start;
    },
    async clear() {
      await step.dispose?.();
      step = undefined;
    },
    async run(count, timed = false) {
      const measure = timed && step.timed ? step.timed : step;
      const times = [];
      let checksum = 0;
      for (let i = 0; i < count; i++) {
        const start = performance.now();
        checksum += await measure();
        times.push((performance.now() - start) / (measure.repetitions ?? 1));
        step.verify?.();
      }
      verify();
      if (!Number.isFinite(checksum)) throw new Error('Non-finite output');
      return { times, checksum };
    },
  };
}
