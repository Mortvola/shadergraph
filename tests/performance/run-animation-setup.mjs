import console from 'node:console';
import { arch, cpus, platform, release } from 'node:os';
import process from 'node:process';
import { runBrowser } from '../browser.mjs';
import { checkEnvironment } from './budgets.mjs';

const fixtures = { dense: 1024, players: 512, nested: 512, emitters: 512 };
async function profile({ page, evaluate, product, jsVersion }) {
  async function heap() {
    await page('HeapProfiler.collectGarbage');
    return (await page('Runtime.getHeapUsage')).usedSize;
  }
  const results = {};
  for (const [name, count] of Object.entries(fixtures)) {
    const phases = ['descriptors', 'components', 'hierarchy', 'play', 'pose'];
    if (name === 'emitters') phases.push('simulate');
    phases.push('stop', 'dispose');
    const prepare = () => evaluate(`setupProfile.prepare("${name}", ${count})`);
    const measure = phase => evaluate(`setupProfile.measure("${phase}")`);
    await prepare();
    for (const phase of phases) await measure(phase);

    const before = await heap();
    await prepare();
    const rows = { inputs: { bytes: await heap() - before } };
    for (const phase of phases) {
      const metrics = await measure(phase);
      rows[phase] = { ...metrics, bytes: await heap() - before };
    }
    results[name] = rows;
  }
  return { product, jsVersion, platform: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, results };
}

const reports = [];
for (let i = 0; i < 3; i++) {
  const report = await runBrowser('tests/performance/animation-setup.mjs', profile);
  checkEnvironment(reports[0] ?? report, report);
  reports.push(report);
}
const summary = reports[0];
const rows = [];
for (const [name, phases] of Object.entries(summary.results)) {
  let previous = 0;
  for (const [phase, metrics] of Object.entries(phases)) {
    for (const field of Object.keys(metrics)) {
      const values = reports.map(report => report.results[name][phase][field]).sort((a, b) => a - b);
      if (!values.every(Number.isFinite) || (field === 'checksum' && values[0] !== values[2])) {
        throw new Error('Invalid ' + name + ' ' + phase + ' ' + field);
      }
      metrics[field] = Number(values[1].toFixed(3));
    }
    rows.push({ name, phase, ms: metrics.ms, bindingMs: metrics.bindingMs,
      heapMiB: (metrics.bytes / 1048576).toFixed(3), deltaMiB: ((metrics.bytes - previous) / 1048576).toFixed(3) });
    previous = metrics.bytes;
  }
}
if (process.argv.includes('--json')) console.log(JSON.stringify(summary, null, 2));
else console.table(rows);
