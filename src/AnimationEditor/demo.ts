import { createClip, insertKey, type Axis, type Clip } from '../Animation/Clip';

export function examples() {
  let bounce: Clip = { ...createClip(), loop: true };
  function key(axis: Axis, frame: number, value: number) {
    bounce = insertKey(bounce, axis, frame / bounce.frameRate, value);
  }
  key('x', 0, 0);
  key('x', 30, 5);
  key('x', 60, 10);
  for (const [frame, value] of [[0, 0], [12, 6], [24, 0], [33, 3], [42, 0], [48, 1], [54, 0]]) {
    key('y', frame, value);
  }
  key('z', 0, 0);
  key('z', 60, 0);
  const slide = insertKey(insertKey(createClip(), 'x', 0, 0), 'x', 2, 10);
  return [{ name: 'Bounce', clip: bounce }, { name: 'Slide', clip: slide }];
}
