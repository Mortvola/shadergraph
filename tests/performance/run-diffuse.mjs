import { runExperiments } from './run-calibration-experiments.mjs';
import { ev,kelvin } from './diffuse-settings.mjs';
await runExperiments('tests/performance/diffuse.mjs',{
  bake: 'window.diffuse("bake")',
  control: 'window.diffuse("control")',
  direct: 'window.diffuse("direct")',
  chart: 'window.chart(true,'+JSON.stringify({ ev,kelvin })+')',
});
