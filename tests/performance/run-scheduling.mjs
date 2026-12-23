import { argv } from 'node:process';
import { runExperiments } from './run-calibration-experiments.mjs';

const visible = argv.includes('--visible');
const smoke = argv.includes('--smoke');
const mode = visible ? 'visible' : 'headless';
await runExperiments('tests/performance/scheduling.mjs', {
  [mode]: 'window.measureSchedule(' + smoke + ')',
}, undefined, { visible, timeoutMs: 15 * 60 * 1000 });
