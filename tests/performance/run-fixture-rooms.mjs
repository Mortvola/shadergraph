import { runExperiments } from './run-calibration-experiments.mjs';

const modes = ['control', 'direct', 'unassigned', 'static', 'probe', 'full'];
await runExperiments('tests/performance/fixture-rooms.mjs',
  Object.fromEntries(modes.map(mode => [mode, 'window.fixtureRoom("' + mode + '")'])),
  undefined, { timeoutMs: 300000 });
