import { runExperiments } from './run-calibration-experiments.mjs';

await runExperiments('tests/performance/upload-audit.mjs', {
  room: 'window.auditRoom()', arena: 'window.auditArena()', replacement: 'window.auditReplacement()',
});
