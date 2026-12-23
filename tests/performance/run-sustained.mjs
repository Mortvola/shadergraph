import { argv } from 'node:process';
import { runExperiments } from './run-calibration-experiments.mjs';

await runExperiments('tests/performance/sustained-room-entry.mjs', {
  table: argv.includes('--smoke') ? 'window.sustainedRoom(1, 15, 60)' : 'window.sustainedRoom(6, 120, 600)',
}, undefined, { timeoutMs: 15 * 60 * 1000 });
