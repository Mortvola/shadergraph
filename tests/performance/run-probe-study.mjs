import { runExperiments } from './run-calibration-experiments.mjs';

await runExperiments('tests/performance/probe-study.mjs', {
  refresh: 'window.probeRefreshStudy()',
  surface: 'window.probeSurfaceStudy()',
}, undefined, { timeoutMs: 5 * 60 * 1000 });
