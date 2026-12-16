import { particleGesture } from '../inspector/particle-gestures.mjs';
import { install } from './workloads.mjs';

// One continuous gesture. Batch eight previews per timing sample to stay
// above the browser clock resolution. Heap sampling uses single previews.
async function drag(name) {
  const gesture = await particleGesture(name);
  gesture.begin();
  let n = 0;
  const step = () => {
    n = n % 63 + 1;
    if (!gesture.move(n)) throw new Error('Rejected preview for ' + name);
    return Math.round(gesture.read() * 1e6);
  };
  step.timed = () => {
    let result = 0;
    for (let i = 0; i < 8; i++) result += step();
    return result;
  };
  step.timed.repetitions = 8;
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
