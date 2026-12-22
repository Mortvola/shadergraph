import { runExperiments } from './run-calibration-experiments.mjs';

await runExperiments('tests/performance/table-isolation.mjs', { table: 'window.tableIsolation()' });
