import { argv } from 'node:process';
import { runExperiments } from './run-calibration-experiments.mjs';

await runExperiments('tests/performance/upload-pilot.mjs', {
  still: 'window.uploadPilot(' + argv.includes('--smoke') + ')',
}, undefined, { timeoutMs: 15 * 60 * 1000 });
