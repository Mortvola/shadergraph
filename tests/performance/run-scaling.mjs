import console from 'node:console';
import { arch, cpus, platform, release } from 'node:os';
import { runBrowser } from '../browser.mjs';
import process from 'node:process';
import { readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { cases, fanoutCases, pausedCases, summarize, validate } from './scaling-report.mjs';

async function measure({ page, evaluate, product, jsVersion }) {
  const results = {};
  async function heap() {
    await page('HeapProfiler.collectGarbage');
    return (await page('Runtime.getHeapUsage')).usedSize;
  }
  for (const { name, size, repetitions, key } of workloads) {
    const setupCase = () => evaluate(`scaling.setup("${name}", ${size})`);
    await setupCase();
    await evaluate(`scaling.run(3, ${repetitions})`);
    await evaluate('scaling.clear()');
    const before = await heap();
    const setup = await setupCase();
    const run = count => evaluate(`scaling.run(${count}, ${repetitions})`);
    await run(3);
    const active = await heap();
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await run(10));
    const end = await heap();
    // Profile separately so allocation sampling cannot affect the timing batches.
    await page('HeapProfiler.startSampling', { samplingInterval: 16384,
      includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await evaluate(`scaling.sample(${10 * repetitions})`);
    const { profile } = await page('HeapProfiler.stopSampling');
    await evaluate('scaling.verify()');
    const allocatedBytesPerStep = profile.samples.reduce((sum, sample) => sum + sample.size, 0) / (10 * repetitions);
    await evaluate('scaling.clear()');
    const disposed = await heap();
    const times = runs.flatMap(run => run.times).sort((a, b) => a - b);
    results[key] = { ...setup, allocatedBytesPerStep, repetitions, samples: times.length,
      medianMs: times[14], p95Ms: times[28], activeBytes: active - before,
      growthBytes: end - active, disposedBytes: disposed - before, checksums: runs.map(run => run.checksum) };
  }
  return { product, jsVersion, platform: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, results };
}
const args = process.argv.slice(2);
const suites = { scaling: cases, fanout: fanoutCases, paused: pausedCases };
const suite = ['--fanout', '--paused'].includes(args[0]) ? args.shift().slice(2) : 'scaling';
const workloads = suites[suite];
if (args.length && (args.length !== 2 || !['--capture', '--baseline'].includes(args[0]))) {
  throw new Error(`Usage: npm run bench:${suite} -- [--capture FILE | --baseline FILE]`);
}
const capture = args[0] === '--capture';
const baseline = capture ? undefined : JSON.parse(readFileSync(args[1] ??
  new URL(`./milestone-10/${suite}.json`, import.meta.url), 'utf8'));
if (baseline) validate(baseline, baseline, workloads);
const reports = [];
for (let i = 1; i <= 3; i++) {
  console.log('Scaling launch ' + i + '/3');
  const report = await runBrowser('tests/performance/scaling.mjs', measure);
  validate(baseline ?? report, report, workloads);
  reports.push(report);
}
const summary = summarize(reports, workloads);
if (capture) writeFileSync(args[1], JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
const mib = bytes => (bytes / 1048576).toFixed(3);
console.table(Object.entries(summary.results).map(([key, row]) => ({
  workload: key, setupMs: row.setupMs, playMs: row.playMs, medianMs: row.medianMs, p95Ms: row.p95Ms,
  activeMiB: mib(row.activeBytes), growthMiB: mib(row.growthBytes), disposedMiB: mib(row.disposedBytes),
  sampledKiB: (row.allocatedBytesPerStep / 1024).toFixed(1),
  ...(baseline && { 'median change %': ((row.medianMs / baseline.results[key].medianMs - 1) * 100).toFixed(1) }),
})));
