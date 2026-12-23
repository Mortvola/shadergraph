import { runExperiments } from './run-calibration-experiments.mjs';

await runExperiments('tests/performance/shadow-study.mjs', {
  room: 'window.studyRoomShadows(false)',
  roomReference: 'window.studyRoomShadows(true)',
  arena: 'window.studyArenaShadows(false)',
  arenaReference: 'window.studyArenaShadows(true)',
});
