import type { Outline, OutlinePoint } from '../Renderer/Drawables/Shapes/OutlineDefinition.ts';
import { splitOutlineCubic } from '../Renderer/Drawables/Shapes/sampleOutline.ts';

export type Control = 'anchor' | 'incoming' | 'outgoing';
const point = ({ x, z }: OutlinePoint) => ({ x, z });
const add = (a: OutlinePoint, b: OutlinePoint) => ({ x: a.x + b.x, z: a.z + b.z });
const offset = (to: OutlinePoint, from: OutlinePoint, scale = 1) =>
  ({ x: (to.x - from.x) * scale, z: (to.z - from.z) * scale });

export function moveControl(loop: Outline, i: number, control: Control, value: OutlinePoint): Outline {
  const next = loop.slice();
  next[i] = control === 'anchor' ? { ...loop[i], ...point(value) } : { ...loop[i], [control]: point(value) };
  return next;
}

// The selected knot owns the following edge, including the last-to-first edge.
// Always update both ends together. Do not disturb handles on neighboring edges.
export function toggleCurve(loop: Outline, i: number): Outline {
  const next = loop.map(k => ({ ...k }));
  const a = next[i], b = next[(i + 1) % next.length];
  if (a.outgoing) {
    delete a.outgoing;
    delete b.incoming;
  } else {
    a.outgoing = offset(b, a, 1 / 3);
    b.incoming = offset(a, b, 1 / 3);
  }
  return next;
}

// An explicit position relocates the new midpoint with its handles. Without
// one, splitting preserves the exact polynomial on each half of the edge.
export function insertKnot(loop: Outline, i: number, position?: OutlinePoint): Outline {
  const next = loop.map(k => ({ ...k }));
  const a = next[i], b = next[(i + 1) % next.length];
  if (a.outgoing && b.incoming) {
    const [left, right] = splitOutlineCubic([a, add(a, a.outgoing), add(b, b.incoming), b], 0.5);
    const mid = left[3];
    a.outgoing = offset(left[1], a);
    b.incoming = offset(right[2], b);
    next.splice(i + 1, 0, {
      ...point(position ?? mid), incoming: offset(left[2], mid), outgoing: offset(right[1], mid),
    });
  } else {
    next.splice(i + 1, 0, position ? point(position) : add(a, offset(b, a, 0.5)));
  }
  return next;
}

export function deleteKnot(loop: Outline, i: number): Outline {
  const next = loop.map(k => ({ ...k }));
  delete next[(i + next.length - 1) % next.length].outgoing;
  delete next[(i + 1) % next.length].incoming;
  next.splice(i, 1);
  return next;
}
