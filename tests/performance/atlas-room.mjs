/* global performance */
import { referenceFor, referenceKey } from '../../src/Scene/SceneObjectReference';
import { packLightmapAtlas } from '../../src/Renderer/Drawables/LightmapAtlas';
import { verifyIsolation } from '../rendering/lightmap-atlas.mjs';
import { drawable } from './room-fixture.mjs';
import { check } from '../inspector/input.mjs';

// Count unique texel centers, including the boundary of a triangle only once.
function raster(chart, { indices, uv }, tile, size, mask) {
  const { scale, offset } = tile;
  const point = i => [0, 1].map(k => (uv[indices[i]*2+k]*scale[k] + offset[k])*size);
  let covered = 0;
  for (let i = chart.firstIndex; i < chart.firstIndex + chart.indexCount; i += 3) {
    const [a, b] = point(i), [c, d] = point(i+1), [e, f] = point(i+2);
    for (let y = Math.floor(Math.min(b,d,f))+0.5; y <= Math.max(b,d,f); y++) {
      for (let x = Math.floor(Math.min(a,c,e))+0.5; x <= Math.max(a,c,e); x++) {
        if ((c-a)*(y-b) < (d-b)*(x-a) || (e-c)*(y-d) < (f-d)*(x-c) || (a-e)*(y-f) < (b-f)*(x-e)) continue;
        const index = (y-0.5)*size + x-0.5;
        if (!mask[index]) covered++;
        mask[index] = 1;
      }
    }
  }
  return covered;
}

export function atlasAudit(root, nodes, density) {
  const receivers = nodes.map(node => ({
    key: referenceKey(referenceFor(root, node)), geometry: drawable(node).drawable.mesh,
    transform: node.renderNode.transform,
  }));
  const start = performance.now();
  const atlas = packLightmapAtlas(receivers, { density });
  const elapsedMs = +(performance.now()-start).toFixed(2);
  const { mapped, mappedArea, allocated, size, pageBytes } = atlas;
  const mask = new Uint8Array(size*size);
  const fallback = {};
  let covered = 0, empty = 0, area = 0, placements = 0, partial = 0, count = 0;
  for (const { geometry, bindings } of atlas.placements.values()) {
    const streams = geometry.copyStreams();
    let hits = 0;
    bindings.forEach(({ tile, area: worldArea }, i) => {
      area += worldArea;
      count++;
      if (typeof tile === 'string') {
        fallback[tile] = (fallback[tile] ?? 0) + 1;
        return;
      }
      hits++;
      const pixels = raster(geometry.charts[i], streams, tile, size, mask);
      covered += pixels;
      if (!pixels) empty++;
    });
    if (hits) placements++;
    if (hits && hits < bindings.length) partial++;
  }
  verifyIsolation(atlas, mask);
  check(!empty && count === 992 && mapped > 0 && covered <= allocated && allocated <= mask.length,
    'Room atlas coverage');
  if (density === 32) {
    check(mappedArea > 0.99 * area && !fallback.full && pageBytes === 11010048, 'Default atlas budget');
  }
  if (density === 64) check(fallback.full > 0, 'Expected probe fallback on a saturated page');
  return { density, mapped, placements, partial, fallback, area, mappedArea, covered, empty,
    allocated, pageBytes, elapsedMs };
}
