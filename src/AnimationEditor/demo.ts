// Session-only examples. Frames are display coordinates in this mockup.
export const fps = 30;
export const end = 60;
export type Track = Map<number, number>;
export type Clip = { name: string, tracks: Track[], loop: boolean };

export function examples(): Clip[] {
  return [
    { name: 'Bounce', loop: true, tracks: [
      new Map([[0, 0], [30, 5], [60, 10]]),
      new Map([[0, 0], [12, 6], [24, 0], [33, 3], [42, 0], [48, 1], [54, 0]]),
      new Map([[0, 0], [60, 0]]),
    ] },
    { name: 'Slide', loop: false, tracks: [new Map([[0, 0], [60, 10]]), new Map(), new Map()] },
  ];
}

export function sorted(track: Track) {
  return [...track].sort(([a], [b]) => a - b);
}

export function sample(track: Track, frame: number) {
  const points = sorted(track);
  if (!points.length) return 0;
  let [time, value] = points[0];
  if (frame <= time) return value;
  for (const [next, target] of points.slice(1)) {
    if (frame <= next) return value + (target - value) * (frame - time) / (next - time);
    time = next;
    value = target;
  }
  return value;
}

// A summary diamond moves only the axes keyed there. Reject the entire
// gesture if even one destination is occupied.
export function move(tracks: Track[], axis: number, from: number, to: number) {
  const affected = (track: Track, i: number) => (axis === -1 || axis === i) && track.has(from);
  if (to < 0 || to > end || tracks.some((track, i) => affected(track, i) && track.has(to))) return tracks;
  return tracks.map((track, i) => {
    if (!affected(track, i)) return track;
    const copy = new Map(track);
    copy.delete(from);
    return copy.set(to, track.get(from)!);
  });
}
