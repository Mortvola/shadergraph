import console from 'node:console';
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import {
  animationWorkloads, checkEnvironment, compare, particleEditWorkloads, particleWorkloads, summarize,
} from './budgets.mjs';

const args = process.argv.slice(2);
const flag = ['--animation', '--particles', '--particle-edits'].includes(args[0]) ? args.shift() : undefined;
const suite = flag?.slice(2) ?? 'properties';
const { workloads, reference } = {
  properties: { reference: './baseline.json' },
  'particle-edits': { workloads: particleEditWorkloads, reference: './particle-edits-baseline.json' },
  particles: { workloads: particleWorkloads, reference: './particle-baseline.json' },
  animation: { workloads: animationWorkloads, reference: './animation-baseline.json' },
}[suite];
if (args.length && (args.length !== 2 || !['--baseline', '--capture'].includes(args[0]))) {
  throw new Error('Usage: npm run check:' + suite + ' -- [--baseline FILE | --capture FILE]');
}
const capture = args[0] === '--capture';
const file = args[1] ?? new URL(reference, import.meta.url);
const baseline = capture ? undefined : JSON.parse(readFileSync(file, 'utf8'));
const runner = fileURLToPath(new URL('./run.mjs', import.meta.url));
const reports = [];
for (let i = 1; i <= 3; i++) {
  console.log(`${suite} benchmarks, browser launch ${i}/3`);
  const command = flag ? [runner, flag, '--json'] : [runner, '--json'];
  const report = JSON.parse(execFileSync(process.execPath, command, { encoding: 'utf8', stdio: 'pipe' }));
  if (baseline) checkEnvironment(baseline, report);
  reports.push(report);
}

const current = summarize(reports, workloads);
console.table(Object.entries(current.results).map(([name, row]) => ({
  name, medianMs: row.medianMs, p95Ms: row.p95Ms, setupMs: row.setupMs,
  heapMiB: (row.retainedBytes / 1048576).toFixed(2),
  allocatedKiB: (row.allocatedBytesPerStep / 1024).toFixed(1), collections: row.collections, gcMs: row.gcMs,
})));
if (capture) {
  writeFileSync(file, JSON.stringify(current, null, 2) + '\n', { flag: 'wx' });
  console.log(`Saved baseline to ${file}`);
} else {
  const failures = compare(baseline, current, workloads);
  if (failures.length) {
    console.error(suite + ' regression limits exceeded');
    console.table(failures);
    process.exitCode = 1;
  } else {
    console.log('All ' + suite + ' workloads passed their regression checks.');
  }
}
