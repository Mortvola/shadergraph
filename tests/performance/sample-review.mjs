import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setInterval, clearInterval } from 'node:timers';

export async function resident(pid) {
  const { stdout } = await promisify(execFile)('ps',['-axo','pid=,ppid=,rss=']);
  const rows = stdout.trim().split('\n').map(row => row.trim().split(/\s+/).map(Number));
  const sum = id => rows.filter(([,parent]) => parent === id).reduce((n,[child,,rss]) => n+rss+sum(child),0);
  return rows.find(([id]) => id === pid)[2]+sum(pid);
}

// Sample the complete Chrome process tree, including the GPU process.
export async function sampleReview({ evaluate, product, pid }, expression) {
  let peakKiB = await resident(pid);
  let samplingError;
  const timer = setInterval(async () => {
    try {
      peakKiB = Math.max(peakKiB, await resident(pid));
    } catch (error) {
      samplingError = error;
    }
  }, 1000);
  try {
    const trial = await evaluate(expression);
    if (samplingError) throw samplingError;
    return { product, peakKiB, ...trial };
  } finally {
    clearInterval(timer);
  }
}
