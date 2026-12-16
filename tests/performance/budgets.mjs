// Each allowance is the larger of a fractional increase and an absolute noise floor.
export const budgets = {
  medianMs: [0.20, 0.4],
  p95Ms: [0.25, 0.5],
  setupMs: [0.40, 2],
  retainedBytes: [0.10, 64 * 1024],
  allocatedBytesPerStep: [0.15, 4096],
  collections: [0.30, 3],
  gcMs: [0.50, 2],
};

const workloads = ['plain', 'property', 'runtime', 'instantiate', 'staticScene', 'animation', 'script', 'particles'];
const environment = ['product', 'jsVersion', 'platform', 'release', 'arch', 'cpu'];

export function checkEnvironment(reference, report) {
  for (const key of environment) {
    if (!reference[key] || reference[key] !== report[key]) {
      throw new Error(`Incompatible ${key}: expected ${reference[key]}, got ${report[key]}. `
        + 'Capture a baseline on this machine and browser using the unchanged editor.');
    }
  }
}

function validate(report) {
  if (Object.keys(report.results).length !== workloads.length) throw new Error('Unexpected workload count');
  for (const name of workloads) {
    const row = report.results[name];
    for (const metric of Object.keys(budgets)) {
      if (!Number.isFinite(row?.[metric]) || row[metric] < 0) throw new Error(`Invalid ${name}.${metric}`);
    }
    if (row.medianMs === 0 || row.p95Ms < row.medianMs) throw new Error(`Invalid ${name} timings`);
    if (row.checksums?.length !== 3 || !row.checksums.every(Number.isFinite)) {
      throw new Error(`Invalid ${name} checksums`);
    }
  }
}

function checkOutputs(reference, report) {
  for (const name of workloads) {
    const expected = reference.results[name].checksums;
    if (report.results[name].checksums.some((value, index) => value !== expected[index])) {
      throw new Error(`Changed ${name} output. Verify correctness before comparing performance.`);
    }
  }
}

export function summarize(reports) {
  if (reports.length !== 3) throw new Error('Expected three independent browser launches');
  const summary = { results: {} };
  for (const key of environment) summary[key] = reports[0][key];
  const samples = reports.map(report => {
    checkEnvironment(summary, report);
    const results = {};
    for (const name of workloads) {
      const row = report.results[name];
      if (row?.runs?.length !== 3 || row.runs.some(run =>
        run.times.length !== 30 || run.times.some(time => !Number.isFinite(time) || time < 0))) {
        throw new Error(`Incomplete ${name} samples`);
      }
      results[name] = { ...row, checksums: row.runs.map(run => run.checksum) };
    }
    validate({ results });
    return { results };
  });
  for (const sample of samples.slice(1)) checkOutputs(samples[0], sample);
  for (const name of workloads) {
    const row = { checksums: samples[0].results[name].checksums };
    for (const metric of Object.keys(budgets)) {
      const values = samples.map(sample => sample.results[name][metric]).sort((a, b) => a - b);
      row[metric] = Number(values[1].toFixed(name === 'staticScene' && metric.endsWith('Ms') ? 9 : 4));
    }
    summary.results[name] = row;
  }
  return summary;
}

export function compare(baseline, current) {
  // The new runtime accessor must meet the direct-field budget, including
  // when checking against a pre-migration baseline without a runtime row.
  const reference = { ...baseline, results: { ...baseline.results, runtime: baseline.results.plain } };
  checkEnvironment(reference, current);
  validate(reference);
  validate(current);
  checkOutputs(reference, current);
  const failures = [];
  for (const name of workloads) {
    for (const [metric, [fraction, floor]] of Object.entries(budgets)) {
      const base = reference.results[name][metric];
      const limit = Number((base + Math.max(base * fraction, floor)).toFixed(4));
      const actual = current.results[name][metric];
      if (actual > limit) failures.push({ name, metric, base, actual, limit });
    }
  }
  return failures;
}
