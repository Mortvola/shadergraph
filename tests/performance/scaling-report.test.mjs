import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { cases, fanoutCases, pausedCases, summarize, validate } from './scaling-report.mjs';

const reference = () => JSON.parse(readFileSync(new URL('./milestone-10/scaling.json', import.meta.url), 'utf8'));

test('scaling reference covers all sizes and permits signed post-GC deltas', () => {
  const report = reference();
  assert.equal(new Set(cases.map(c => c.key)).size, 21);
  report.results.prefabBack512.growthBytes = -128;
  report.results.cachedSwitch32.disposedBytes = -4096;
  validate(reference(), report);
});

test('scaling reports use independent medians and reject changed outputs or environments', () => {
  const reports = [reference(), reference(), reference()];
  for (const [i, report] of reports.entries()) {
    report.results.players32.medianMs = [1, 2, 50][i];
    report.results.players32.p95Ms = [52, 51, 53][i];
  }
  const row = summarize(reports).results.players32;
  assert.equal(row.medianMs, 2);
  assert.equal(row.p95Ms, 52);
  assert.throws(() => summarize(reports.slice(1)), /three independent/);
  reports[2].results.nestedBlend128.checksums[2]++;
  assert.throws(() => summarize(reports), /Changed output/);
  reports[1].cpu = 'different';
  assert.throws(() => summarize(reports), /Incompatible cpu/);
});

test('missing cases, invalid metrics and changed batching invalidate scaling comparisons', () => {
  const baseline = reference();
  for (const patch of [{ samples: 29 }, { repetitions: 0 }, { medianMs: 0 }, { activeBytes: -1 },
    { playMs: undefined }, { growthBytes: NaN }, { allocatedBytesPerStep: Infinity }, { checksums: [1] }]) {
    const report = reference();
    Object.assign(report.results.pausedTint32, patch);
    assert.throws(() => validate(baseline, report), /pausedTint32/);
  }
  const report = reference();
  delete report.results.replayTicks90;
  assert.throws(() => validate(baseline, report), /workload count/);
});

test('fan-out captures compare all six modes independently of the general scaling suite', () => {
  const report = JSON.parse(readFileSync(new URL('./milestone-10/fanout.json', import.meta.url), 'utf8'));
  assert.equal(new Set(fanoutCases.map(c => c.key)).size, 18);
  validate(report, report, fanoutCases);
  assert.throws(() => validate(report, report), /workload count/);
  const copy = summarize([report, report, report], fanoutCases);
  copy.results.crossfade512 = { ...copy.results.crossfade512, checksums: [0, 0, 0] };
  assert.throws(() => validate(report, copy, fanoutCases), /Changed output for crossfade512/);
});

test('paused profiles keep live edits separate from structural refreshes and replay', () => {
  const report = JSON.parse(readFileSync(new URL('./milestone-10/paused.json', import.meta.url), 'utf8'));
  assert.equal(new Set(pausedCases.map(c => c.key)).size, 30);
  validate(report, report, pausedCases);
  assert.throws(() => validate(report, report), /workload count/);
  const copy = summarize([report, report, report], pausedCases);
  copy.results.pausedRefresh512.repetitions = copy.results.liveBlend512.repetitions;
  assert.throws(() => validate(report, copy, pausedCases), /Incomplete samples for pausedRefresh512/);
});
