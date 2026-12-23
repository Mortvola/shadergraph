import { argv } from 'node:process';
import { loads } from './arena-model.mjs';
import { runExperiments } from './run-calibration-experiments.mjs';

const smoke = argv.includes('--smoke');
const cases = smoke ? ['normal'] : Object.keys(loads);
await runExperiments('tests/performance/fixture-arena-entry.mjs',
  Object.fromEntries(cases.map(name => [name, `window.fixtureArena("${name}", ${smoke})`])));
