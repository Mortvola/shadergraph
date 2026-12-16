import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { animationWorkloads, compare, particleEditWorkloads, particleWorkloads, summarize } from './budgets.mjs';

// Keep test timings independent of the reference machine and future baseline updates.
function reference() {
  const report = JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8'));
  report.results.runtime = { ...report.results.plain };
  for (const row of Object.values(report.results)) {
    Object.assign(row, { medianMs: 1, p95Ms: 2, setupMs: 10, retainedBytes: 1000000,
      allocatedBytesPerStep: 0, collections: 5, gcMs: 1 });
  }
  return report;
}

function launch() {
  const report = reference();
  for (const row of Object.values(report.results)) {
    row.runs = row.checksums.map(checksum => ({ checksum, times: Array(30).fill(row.medianMs) }));
  }
  return report;
}

test('a single noisy browser launch cannot fail a metric, two regressions do', () => {
  const slow = launch();
  slow.results.particles.medianMs = 5;
  slow.results.particles.p95Ms = 6;
  assert.deepEqual(compare(reference(), summarize([slow, launch(), launch()])), []);
  const failures = compare(reference(), summarize([slow, launch(), slow]));
  assert.deepEqual(failures.map(row => row.metric), ['medianMs', 'p95Ms']);
});

test('limits include the boundary, apply absolute floors and accept improvements', () => {
  const candidate = reference();
  candidate.results.plain.medianMs = 1.4;
  candidate.results.plain.p95Ms = 2.5;
  candidate.results.property.medianMs = 0.5;
  candidate.results.property.allocatedBytesPerStep = 4096;
  assert.deepEqual(compare(reference(), candidate), []);
  candidate.results.plain.medianMs = 1.5;
  candidate.results.property.allocatedBytesPerStep++;
  assert.deepEqual(compare(reference(), candidate).map(row => row.metric), ['medianMs', 'allocatedBytesPerStep']);
});

test('report every exceeded limit including setup, retained memory and GC', () => {
  const candidate = reference();
  Object.assign(candidate.results.staticScene, { setupMs: 150, retainedBytes: 30000000, collections: 200, gcMs: 20 });
  assert.deepEqual(compare(reference(), candidate).map(row => row.metric),
    ['setupMs', 'retainedBytes', 'collections', 'gcMs']);
});

test('incompatible environments and changed outputs invalidate comparisons', () => {
  const candidate = reference();
  candidate.product = 'Other browser';
  assert.throws(() => compare(reference(), candidate), /Incompatible product/);
  const changed = launch();
  changed.results.animation.runs[0].checksum++;
  assert.throws(() => summarize([launch(), changed, launch()]), /Changed animation output/);
  assert.throws(() => compare(reference(), summarize([changed, changed, changed])), /Changed animation output/);
});

test('missing workloads, invalid metrics and incomplete timing batches cannot pass', () => {
  const partial = launch();
  partial.results.script.runs[0].times.pop();
  assert.throws(() => summarize([launch(), launch(), partial]), /Incomplete script samples/);
  const candidate = reference();
  candidate.results.staticScene.gcMs = NaN;
  assert.throws(() => compare(reference(), candidate), /Invalid staticScene.gcMs/);
  delete candidate.results.script;
  assert.throws(() => compare(reference(), candidate), /workload count/);
});

test('relative timing and memory allowances apply beyond the noise floors', () => {
  const base = reference();
  const candidate = reference();
  Object.assign(base.results.property, { medianMs: 10, p95Ms: 15, allocatedBytesPerStep: 100000 });
  Object.assign(candidate.results.property, { medianMs: 12, p95Ms: 18.75, allocatedBytesPerStep: 115000 });
  assert.deepEqual(compare(base, candidate), []);
  Object.assign(candidate.results.property, { medianMs: 12.1, p95Ms: 19, allocatedBytesPerStep: 115001 });
  assert.deepEqual(compare(base, candidate).map(row => row.metric), ['medianMs', 'p95Ms', 'allocatedBytesPerStep']);
});

test('runtime reads must meet the plain field budget even with the original baseline', () => {
  const baseline = reference();
  delete baseline.results.runtime;
  const candidate = reference();
  assert.deepEqual(compare(baseline, candidate), []);
  candidate.results.runtime.medianMs = 1.5;
  assert.deepEqual(compare(baseline, candidate).map(row => row.name), ['runtime']);
  delete candidate.results.runtime;
  assert.throws(() => compare(baseline, candidate), /workload count/);
});

test('particle comparisons require the full suite, seeded output and rendering budgets', () => {
  const baseline = JSON.parse(readFileSync(new URL('./particle-baseline.json', import.meta.url), 'utf8'));
  const candidate = JSON.parse(JSON.stringify(baseline));
  assert.deepEqual(compare(baseline, candidate, particleWorkloads), []);
  candidate.results.billboardDraw.p95Ms *= 2;
  assert.deepEqual(compare(baseline, candidate, particleWorkloads).map(row => row.name), ['billboardDraw']);
  candidate.results.lifetimeMotion.checksums[1]++;
  assert.throws(() => compare(baseline, candidate, particleWorkloads), /Changed lifetimeMotion output/);
  delete candidate.results.groundImpacts;
  assert.throws(() => compare(baseline, candidate, particleWorkloads), /workload count/);
});

test('animation checks require complete playback, material output and allocation budgets', () => {
  const baseline = JSON.parse(readFileSync(new URL('./animation-baseline.json', import.meta.url), 'utf8'));
  const candidate = JSON.parse(JSON.stringify(baseline));
  assert.deepEqual(compare(baseline, candidate, animationWorkloads), []);
  candidate.results.denseTracks.allocatedBytesPerStep += 10000000;
  candidate.results.materialSwap.p95Ms += 100;
  assert.deepEqual(compare(baseline, candidate, animationWorkloads).map(row => [row.name, row.metric]),
    [['denseTracks', 'allocatedBytesPerStep'], ['materialSwap', 'p95Ms']]);
  candidate.results.shaderParameters.checksums[2]++;
  assert.throws(() => compare(baseline, candidate, animationWorkloads), /Changed shaderParameters output/);
  delete candidate.results.partialChannels;
  assert.throws(() => compare(baseline, candidate, animationWorkloads), /workload count/);
});

test('particle editing checks enforce gesture coverage, sampler outputs and allocation limits', () => {
  const baseline = JSON.parse(readFileSync(new URL('./particle-edits-baseline.json', import.meta.url), 'utf8'));
  const candidate = JSON.parse(JSON.stringify(baseline));
  const check = () => compare(baseline, candidate, particleEditWorkloads);
  assert.deepEqual(check(), []);
  candidate.results.gradientKey.allocatedBytesPerStep *= 2;
  candidate.results.lifetimeCurve.p95Ms += 1;
  assert.deepEqual(check().map(row => [row.name, row.metric]),
    [['lifetimeCurve', 'p95Ms'], ['gradientKey', 'allocatedBytesPerStep']]);
  candidate.results.sizeCurve.checksums[0]++;
  assert.throws(check, /Changed sizeCurve output/);
  delete candidate.results.burstCurve;
  assert.throws(check, /workload count/);
});
