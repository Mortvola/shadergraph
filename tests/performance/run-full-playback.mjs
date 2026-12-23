import { argv } from 'node:process';
import { runExperiments } from './run-calibration-experiments.mjs';

// Instrument only the benchmark bundle. Pass the query through the frame's encoder.
const timers = () => [{
  name: 'time-receivers', enforce: 'pre',
  transform(code, id) {
    if (id.endsWith('/Renderer/Renderer.ts')) return code.replace('const baked = indirect &&',
      'if (indirect && timedFrame) commandEncoder.receiverTime = timedFrame.recordPass(\'Lightmap receivers\');' +
      ' const baked = indirect &&');
    if (id.endsWith('/Indirect/Receivers.ts')) return code.replace('label: \'Lightmap receivers\',',
      'label: \'Lightmap receivers\', timestampWrites: encoder.receiverTime,');
  },
}];
const timed = argv[3] !== '--cadence';
const experiment = timed ? { playback: 'window.indirectStudy(true)' } : { cadence: 'window.indirectStudy(false)' };
await runExperiments('tests/performance/full-playback.mjs', experiment, timed ? timers : undefined,
  { timeoutMs: 12 * 60 * 1000 });
