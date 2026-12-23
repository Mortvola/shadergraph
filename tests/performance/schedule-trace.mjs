/* global performance, requestAnimationFrame, setTimeout */
import { GpuTimingFrame } from '../../src/Renderer/GpuTiming';
import { check } from '../inspector/input.mjs';
import { sustainedGpu } from './sustained-gpu.mjs';

const now = () => performance.now();
const round = n => +n.toFixed(3);

// Mirror Renderer.requestPostAnimationFrame. Keep the rAF timestamp, actual
// callback and timer dispatch separate. A completion callback is an upper
// bound on queue retirement, including time waiting for the browser task.
export async function trace({ renderer,device }, edit, timed, warmup, frames) {
  const { queue } = device;
  const rows = [], pending = [];
  const timer = timed && sustainedGpu(renderer,device,GpuTimingFrame,['Final composite','Exposure meter']);
  const first = renderer.framesRendered+warmup+1;
  const { resolveView } = renderer;
  const { submit } = queue;
  let simulationEnd, submission, previous, start, end, gpu, drain;
  if (timed) {
    renderer.resolveView = function(...args) {
      simulationEnd = now();
      return resolveView.apply(this,args);
    };
    queue.submit = function(commands) {
      submit.call(this,commands);
      submission = now();
    };
  }
  try {
    for (let i = 0; i <= warmup+frames; i++) {
      const [timestamp,callback] = await new Promise(resolve => requestAnimationFrame(t => {
        const arrival = now();
        setTimeout(() => resolve([t,arrival]),0);
      }));
      const begin = now();
      const interval = timestamp-(previous ?? timestamp);
      previous = timestamp;
      const id = renderer.framesRendered;
      submission = simulationEnd = undefined;
      edit(i);
      const edited = now();
      await renderer.renderFrame(timestamp,Math.min(0.1,interval/1000));
      end = now();
      check(renderer.framesRendered === id+1,'Dropped submission');
      if (i === warmup) start = end;
      if (i <= warmup) continue;
      const row = [id,round(interval),round(callback-timestamp),round(begin-callback),
        round(edited-begin),round(end-begin)];
      if (timed) {
        check(submission >= simulationEnd && simulationEnd >= edited,'Missing frame stage');
        row.push(round(simulationEnd-edited),round(submission-simulationEnd),round(end-submission),null);
        if (rows.length % 10 === 0) {
          const sent = submission;
          pending.push(queue.onSubmittedWorkDone().then(() => { row[9] = round(now()-sent); }));
        }
      }
      rows.push(row);
    }
    await queue.onSubmittedWorkDone();
    drain = round(now()-end);
    await Promise.all(pending);
  } finally {
    if (timed) {
      delete renderer.resolveView;
      delete queue.submit;
      gpu = await timer.finish();
      gpu.samples = gpu.samples.filter(([id]) => id >= first);
    }
  }
  return { first,rows,gpu,drain,elapsed: round(end-start) };
}
