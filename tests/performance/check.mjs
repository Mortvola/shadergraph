import console from 'node:console';
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import {
  animationWorkloads, checkEnvironment, compare, particleEditWorkloads, particleWorkloads, summarize,
} from './budgets.mjs';

const suites = {
  properties: { reference: './baseline.json' },
  animation: { workloads: animationWorkloads, reference: './animation-baseline.json' },
  particles: { workloads: particleWorkloads, reference: './particle-baseline.json' },
  'particle-edits': { workloads: particleEditWorkloads, reference: './particle-edits-baseline.json' },
};
const runner = fileURLToPath(new URL('./run.mjs', import.meta.url));

function measure(suite, baselines) {
  const reports = [];
  const command = suite === 'properties' ? [runner, '--json'] : [runner, '--' + suite, '--json'];
  for (let i = 1; i <= 3; i++) {
    console.log(`${suite} benchmarks, browser launch ${i}/3`);
    const report = JSON.parse(execFileSync(process.execPath, command, { encoding: 'utf8', stdio: 'pipe' }));
    for (const baseline of baselines) checkEnvironment(baseline, report);
    reports.push(report);
  }
  const current = summarize(reports, suites[suite].workloads);
  console.table(Object.entries(current.results).map(([name, row]) => ({
    name, medianMs: row.medianMs, p95Ms: row.p95Ms, setupMs: row.setupMs,
    heapMiB: (row.retainedBytes / 1048576).toFixed(2),
    allocatedKiB: (row.allocatedBytesPerStep / 1024).toFixed(1), collections: row.collections, gcMs: row.gcMs,
  })));
  return current;
}

function check(suite, files) {
  const baselines = files.map(file => JSON.parse(readFileSync(file, 'utf8')));
  const current = measure(suite, baselines);
  const count = Object.keys(current.results).length;
  for (const [index, baseline] of baselines.entries()) {
    const failures = compare(baseline, current, suites[suite].workloads);
    const passed = count - new Set(failures.map(row => row.name)).size;
    console.log(`${suite} passed ${passed}/${count} against ${files[index]}`);
    if (failures.length) {
      console.table(failures);
      process.exitCode = 1;
    }
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--integration') {
  // Compare each capture twice. Particle editing was introduced after 10.0.
  for (const [suite, { reference }] of Object.entries(suites)) {
    const files = [new URL(reference, import.meta.url)];
    if (suite !== 'particle-edits') files.push(new URL(`./milestone-10/${suite}.json`, import.meta.url));
    check(suite, files);
  }
} else {
  const flag = ['--animation', '--particles', '--particle-edits'].includes(args[0]) ? args.shift() : undefined;
  const suite = flag?.slice(2) ?? 'properties';
  if (args.length && (args.length !== 2 || !['--baseline', '--capture'].includes(args[0]))) {
    throw new Error('Usage: npm run check:' + suite + ' -- [--baseline FILE | --capture FILE]');
  }
  if (args[0] === '--capture') {
    const current = measure(suite, []);
    writeFileSync(args[1], JSON.stringify(current, null, 2) + '\n', { flag: 'wx' });
    console.log(`Saved baseline to ${args[1]}`);
  } else {
    check(suite, [args[1] ?? new URL(suites[suite].reference, import.meta.url)]);
  }
}
