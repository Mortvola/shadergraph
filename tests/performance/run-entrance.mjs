import { runExperiments } from './run-calibration-experiments.mjs';

const experiments = {
  textures: 'window.textureCoverage()', original: 'window.entrance(true)',
  neutral: 'window.entrance(false)', chart: 'window.chart(true)',
};
await runExperiments('tests/performance/entrance.mjs',experiments);
