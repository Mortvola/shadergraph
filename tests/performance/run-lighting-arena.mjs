import { argv } from 'node:process';
import { runExperiments } from './run-calibration-experiments.mjs';

const smoke = argv[3] === '--smoke';
const block = smoke ? 0 : Number(argv[3]);
if (!Number.isInteger(block) || block < 0 || block > 5) throw new Error('Expected a block number 0–5 or --smoke');
await runExperiments('tests/performance/lighting-arena.mjs',
  { arena: `window.studyArenaLighting(${smoke}, ${block})` }, undefined, { timeoutMs: 5 * 60 * 1000 });
