import { runExperiments } from './run-calibration-experiments.mjs';

await runExperiments('tests/performance/calibrated-room.mjs', {
  initial: 'window.reviewCalibrated()', reopen: 'window.reviewCalibrated()',
});
