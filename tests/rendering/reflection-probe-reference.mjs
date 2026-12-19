// Independent ray/plane reference. The caller supplies a nonzero world-space
// reflection vector and finite positive box half-extents.
export function projectReflection(position, ray, center, extent, fade) {
  const p = Array.from(position, (v, i) => v - center[i]);
  const margin = Math.min(...p.map((v, i) => extent[i] - Math.abs(v)));
  if (margin <= 0) return null;
  let exit = Infinity;
  for (let i = 0; i < 3; i++) {
    if (ray[i] === 0) continue;
    const plane = ray[i] > 0 ? extent[i] : -extent[i];
    exit = Math.min(exit, (plane - p[i]) / ray[i]);
  }
  const hit = p.map((v, i) => v + exit * ray[i]);
  const length = Math.hypot(...hit);
  const width = Math.min(fade, ...extent);
  return { direction: hit.map(v => v / length), weight: width > 0 ? Math.min(1, margin / width) : 1 };
}
