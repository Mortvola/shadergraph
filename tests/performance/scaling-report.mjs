import { checkEnvironment } from './budgets.mjs';

const sizes = [32, 128, 512];
export const cases = Object.entries({
  players: 4, nestedBlend: 4, bindingRefresh: 1, pausedTint: 65,
  replayTicks: 5, prefabBack: 1, cachedSwitch: 32,
}).flatMap(([name, repetitions]) => (name === 'replayTicks' ? [6, 30, 90] : sizes)
  .map(size => ({ name, size, repetitions, key: name + size })));

const metrics = ['setupMs', 'medianMs', 'p95Ms', 'activeBytes', 'growthBytes', 'disposedBytes',
  'allocatedBytesPerStep'];
const signed = ['growthBytes', 'disposedBytes'];

export function validate(reference, report) {
  checkEnvironment(reference, report);
  if (Object.keys(report.results).length !== cases.length) throw new Error('Unexpected scaling workload count');
  for (const { key, repetitions, name } of cases) {
    const row = report.results[key];
    if (row?.repetitions !== repetitions || row.samples !== 30 || row.checksums?.length !== 3
      || !row.checksums.every(Number.isFinite)) throw new Error('Incomplete samples for ' + key);
    if (row.checksums.some((v, i) => v !== reference.results[key].checksums[i])) {
      throw new Error('Changed output for ' + key);
    }
    const fields = ['prefabBack', 'cachedSwitch'].includes(name) ? metrics : [...metrics, 'playMs'];
    for (const field of fields) {
      if (!Number.isFinite(row[field]) || (!signed.includes(field) && row[field] < 0)) {
        throw new Error('Invalid ' + key + '.' + field);
      }
    }
    if (!row.medianMs || row.p95Ms < row.medianMs) throw new Error('Invalid timings for ' + key);
  }
}

export function summarize(reports) {
  if (reports.length !== 3) throw new Error('Expected three independent launches');
  for (const report of reports) validate(reports[0], report);
  const result = { ...reports[0], results: {} };
  for (const { key } of cases) {
    const row = { ...reports[0].results[key] };
    for (const field of [...metrics, 'playMs']) {
      if (row[field] === undefined) continue;
      const values = reports.map(report => report.results[key][field]).sort((a, b) => a - b);
      row[field] = Number(values[1].toFixed(6));
    }
    result.results[key] = row;
  }
  return result;
}
