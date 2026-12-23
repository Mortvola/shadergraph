import { argv } from 'node:process';
import { runExperiments } from './run-calibration-experiments.mjs';

const smoke = argv.includes('--smoke');
await runExperiments('tests/performance/lighting-study.mjs',
  { room: 'window.studyLighting(' + smoke + ')' }, undefined, { timeoutMs: 15 * 60 * 1000 });
