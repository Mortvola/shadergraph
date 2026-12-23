import console from 'node:console';
import process from 'node:process';
import { arch, cpus, platform, release } from 'node:os';
import { omitFont, runBrowser } from '../browser.mjs';

function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const quantile = q => sorted[Math.ceil(q * sorted.length) - 1];
  return { medianMs: quantile(0.5), p95Ms: quantile(0.95) };
}
async function measure({ page, evaluate, traceGC, product, jsVersion }) {
  async function heap() {
    await page('HeapProfiler.collectGarbage');
    return (await page('Runtime.getHeapUsage')).usedSize;
  }

  const names = await evaluate('bench.names');
  const results = {};
  for (const name of names) {
    const before = await heap();
    const setupMs = await evaluate('bench.setup(' + JSON.stringify(name) + ')');
    await evaluate('bench.run(12)');
    const retainedBytes = await heap() - before;
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await evaluate('bench.run(30, true)'));

    // Run tracing and sampling separately. Stopping the profiler can itself trigger GC.
    await heap();
    const gc = await traceGC(() => evaluate('bench.run(20)'));
    await heap();
    await page('HeapProfiler.startSampling', { samplingInterval: 16384,
      includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await evaluate('bench.run(20)');
    const { profile: samplesProfile } = await page('HeapProfiler.stopSampling');
    const allocatedBytesPerStep = samplesProfile.samples.reduce((sum, sample) => sum + sample.size, 0) / 20;
    if (process.argv.includes('--allocations')) {
      const sites = [];
      function visit(node, path) {
        const frame = node.callFrame.functionName || '(anonymous)';
        const stack = [...path.slice(-3), frame];
        if (node.selfSize) sites.push({ stack: stack.join(' → '), bytesPerStep: node.selfSize / 20 });
        for (const child of node.children ?? []) visit(child, stack);
      }
      visit(samplesProfile.head, []);
      console.error(name, sites.sort((a, b) => b.bytesPerStep - a.bytesPerStep).slice(0, 8));
    }
    const timings = stats(runs.flatMap(run => run.times));
    const medians = runs.map(run => stats(run.times).medianMs);
    results[name] = { ...timings, medians, setupMs, retainedBytes, allocatedBytesPerStep,
      collections: gc.length, gcMs: gc.reduce((sum, event) => sum + event.dur, 0) / 1000, runs };

    await evaluate('bench.clear()');
  }
  const cpu = cpus()[0].model;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ product, jsVersion, platform: platform(), release: release(), arch: arch(),
      cpu, results }, null, 2));
  } else {
    console.log(product, cpu, platform(), arch());
    console.table(Object.entries(results).map(([workload, row]) => ({
      workload, 'median ms': row.medianMs.toFixed(2), 'p95 ms': row.p95Ms.toFixed(2),
      'run medians ms': row.medians.map(value => value.toFixed(1)).join(' / '),
      'setup ms': row.setupMs.toFixed(2), 'heap MiB': (row.retainedBytes / 1048576).toFixed(2),
      'sampled KiB/step': (row.allocatedBytesPerStep / 1024).toFixed(1),
      'GCs/20 steps': row.collections, 'GC ms/20 steps': row.gcMs.toFixed(2),
    })));
  }
}

if (process.argv.includes('--particle-edits')) {
  await runBrowser('tests/performance/particle-edits.mjs', measure, [omitFont], 'es');
} else if (process.argv.includes('--animation')) {
  await runBrowser('tests/performance/animation.mjs', measure);
} else if (process.argv.includes('--particles')) {
  await runBrowser('tests/performance/particles.mjs', measure, [omitFont], 'es');
} else {
  await runBrowser('tests/performance/properties.mjs', measure, [omitFont], 'es');
}
