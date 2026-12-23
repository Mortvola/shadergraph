/* global window */
import { irradiance } from '../../src/Renderer/Indirect/Transport';
import { check } from '../inspector/input.mjs';

export const luma = (data, i = 0) => 0.2126 * data[i] + 0.7152 * data[i+1] + 0.0722 * data[i+2];

export function traceTexels({ bake, snapshot }, labels, points) {
  const { atlas, levels: [page] } = bake;
  const size = atlas.size;
  const sources = [...snapshot.offsets].sort((a,b) => b[1]-a[1]);
  const replay = new Map();
  const scratch = new Float32Array(page.length);
  for (const point of points) {
    const [x,y] = point.texel;
    for (const [key, { geometry, bindings }] of atlas.placements) {
      const chart = bindings.findIndex(({ tile: t }) => typeof t !== 'string' &&
        x >= t.x && x < t.x+t.width && y >= t.y && y < t.y+t.height);
      if (chart < 0) continue;
      const { tile } = bindings[chart];
      point.surface = labels.get(key);
      point.edge = Math.min(x-tile.x, y-tile.y, tile.x+tile.width-1-x, tile.y+tile.height-1-y);
      if (!replay.has(tile)) {
        const samples = new Map();
        window.visitTexel = (target,p,n) => samples.set(target, [p,n]);
        const job = window.replayChart(snapshot, snapshot.offsets.get(key), geometry.charts[chart],
          geometry.copyStreams(), tile, scratch, size, 12, 1);
        while (!job.next().done) { /* exhaust the chart */ }
        replay.set(tile,samples);
      }
      // Bilinear filtering can put the screen peak between texels.
      let peak = -1;
      for (let j = y-1; j <= y+1; j++) for (let i = x-1; i <= x+1; i++) {
        const target = (j*size+i)*4;
        if (replay.get(tile).has(target) && (peak < 0 || luma(page,target) > luma(page,peak))) peak = target;
      }
      if (peak < 0) break;
      const [p,n] = replay.get(tile).get(peak);
      point.rawXY = [peak/4 % size, Math.floor(peak/4/size)];
      point.raw = luma(page,peak);
      point.position = p;
      point.normal = n;
      // Log the primary intersections, excluding the shadow visibility queries.
      const tree = snapshot.tree;
      const hit = tree.hit;
      const hits = [];
      tree.hit = function(...args) {
        const id = hit.apply(this,args);
        if (args.length === 2) hits.push(id < 0 ? null : labels.get(sources.find(([,start]) => start <= id)[0]));
        return id;
      };
      const rays = [];
      window.visitRay = rgb => rays.push(luma(rgb));
      try {
        point.replay = luma(window.traceRays(snapshot,p,n,12));
      } finally {
        delete tree.hit;
        delete window.visitRay;
      }
      check(hits.length === 12 && rays.length === 12, 'Incomplete transport trace');
      point.rays = rays;
      point.strongest = hits[rays.indexOf(Math.max(...rays))];
      point.dense = [256,4096,16384].map(count => luma(irradiance(snapshot,p,n,count)));
      break;
    }
  }
}
