import { particleGesture } from '../inspector/particle-gestures.mjs';
import { install } from './workloads.mjs';

// One continuous gesture. Heap sampling uses single previews.
async function drag(name) {
  const gesture = await particleGesture(name);
  gesture.begin();
  let n = 0;
  const step = () => {
    n = n % 63 + 1;
    if (!gesture.move(n)) throw new Error('Rejected preview for ' + name);
    return Math.round(gesture.read() * 1e6);
  };
  const batch = () => {
    let result = 0;
    for (let i = 0; i < 8; i++) result += step();
    return result;
  };
  // Eight rate previews can finish within a single browser clock tick.
  // Replay the same batch so each timed sample ends at the reference value.
  const repeats = name === 'rate' ? 8 : 1;
  step.timed = () => {
    const start = n;
    const checksum = batch();
    for (let i = 1; i < repeats; i++) {
      n = start;
      if (batch() !== checksum) throw new Error('Inconsistent preview batch for ' + name);
    }
    return checksum;
  };
  step.timed.repetitions = 8 * repeats;
  step.verify = () => gesture.verify(n);
  step.dispose = async () => {
    gesture.field.dispose();
    await gesture.scene.pendingSaves;
    if (gesture.read() !== gesture.original || gesture.scene.canUndoScene || gesture.server.writes.length) {
      throw new Error('Cancelling ' + name + ' changed the scene');
    }
  };
  return step;
}

install({
  emissionRate: () => drag('rate'),
  lifetimeCurve: () => drag('lifetime'),
  sizeCurve: () => drag('startSize'),
  gradientKey: () => drag('startColor'),
  burstCurve: () => drag('bursts'),
});
