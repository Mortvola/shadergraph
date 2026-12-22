import { lightmapPadding, packLightmapAtlas } from '../../src/Renderer/Drawables/LightmapAtlas';
import { plane } from '../../src/Renderer/Drawables/Shapes/plane';
import { extrusion } from '../../src/Renderer/Drawables/Shapes/extrusion';
import { defaultExtrusionDefinition } from '../../src/Renderer/Drawables/Shapes/ExtrusionDefinition';
import { check } from '../inspector/input.mjs';

const matrix = (x = 1, y = 1, z = 1) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];

// Give each padded rectangle its own sentinel color. Box-filter the actual
// page down to the last allowed level and check every bilinear footprint
// in the chart bounds, including the extrema between triangle corners.
export function verifyIsolation(atlas, coverage) {
  const { size, gutter, maxMip } = atlas;
  let image = new Uint32Array(size*size);
  const bounds = [];
  let occupied = 0;
  for (const { geometry, bindings } of atlas.placements.values()) {
    bindings.forEach(({ tile }, i) => {
      if (typeof tile === 'string') return;
      const { x, y, width, height, offset, scale } = tile;
      const chart = geometry.charts[i];
      const project = (v, k) => Math.fround(Math.fround(v*Math.fround(scale[k])) + Math.fround(offset[k]))*size;
      const min = chart.min.map(project), max = chart.max.map(project);
      const id = bounds.push({ min, max });
      check(tile.page === 0 && x >= 0 && y >= 0 && x+width <= size && y+height <= size, 'Outside page');
      check(min[0] >= x+gutter-0.001 && min[1] >= y+gutter-0.001
        && max[0] <= x+width-gutter+0.001 && max[1] <= y+height-gutter+0.001, 'Missing border');
      const mask = new Uint8Array(width*height);
      if (coverage) {
        for (let j = 0; j < height; j++) {
          const start = (y+j)*size+x;
          mask.set(coverage.subarray(start, start+width), j*width);
        }
      } else mask[gutter*width+gutter] = 1;
      const padded = lightmapPadding(tile, mask);
      check(padded, 'Empty chart');
      for (let row = y; row < y+height; row++) for (let col = x; col < x+width; col++) {
        check(!image[row*size+col], 'Overlapping allocations');
        const local = (row-y)*width+col-x;
        check(mask[padded[local]] && (!mask[local] || padded[local] === local), 'Invalid gutter source');
        image[row*size+col] = id;
        occupied++;
      }
    });
  }
  check(occupied === atlas.allocated && bounds.length === atlas.mapped, 'Atlas accounting');
  for (let level = 0; level <= maxMip; level++) {
    const n = size >> level;
    for (const [i, { min, max }] of bounds.entries()) {
      const tap = x => Math.floor(x / 2**level - 0.5);
      for (let y = tap(min[1]); y <= tap(max[1])+1; y++) {
        for (let x = tap(min[0]); x <= tap(max[0])+1; x++) {
          check(image[y*n+x] === i+1, 'Filter leaked at mip ' + level);
        }
      }
    }
    if (level === maxMip) break;
    const next = new Uint32Array(n*n/4);
    for (let y = 0; y < n; y += 2) for (let x = 0; x < n; x += 2) {
      const p = y*n+x, id = image[p];
      check(id === image[p+1] && id === image[p+n] && id === image[p+n+1], 'Mixed mip block');
      next[(y/2)*(n/2) + x/2] = id;
    }
    image = next;
  }
}

export function verifyAtlas(rejects) {
  const geometry = plane(1, 1);
  const make = (key, transform = matrix()) => ({ key, geometry, transform });
  const pair = [make('b', matrix(-2, 3)), make('a')];
  const result = packLightmapAtlas(pair);
  verifyIsolation(result);
  const a = result.placements.get('a'), b = result.placements.get('b');
  check(a.geometry === b.geometry && a.bindings[0].area === 1 && b.bindings[0].area === 6, 'Shared mesh area');
  check(b.bindings[0].tile.width === 72 && b.bindings[0].tile.height === 104, 'Anisotropic density');
  const reversed = packLightmapAtlas(pair.reverse());
  check(JSON.stringify([...result.placements]) === JSON.stringify([...reversed.placements]), 'Order dependence');
  const shear = matrix();
  shear[4] = 1;
  shear[12] = 15000;
  const sheared = packLightmapAtlas([make('s', shear)]);
  const [{ area, tile }] = sheared.placements.get('s').bindings;
  check(area === 1 && Math.abs(tile.scale[0]*tile.scale[1]*1024**2 - 1024) < 1e-6, 'Shear area');
  verifyIsolation(sheared);
  const solid = extrusion(defaultExtrusionDefinition);
  const multi = packLightmapAtlas([{ ...make('extrusion'), geometry: solid }]);
  const surfaces = multi.placements.get('extrusion');
  check(new Set(surfaces.geometry.charts.map(c => c.surface)).size === 2
    && multi.mapped === surfaces.geometry.charts.length, 'Separate surface bindings');
  verifyIsolation(multi);
  const border = { width: 3, height: 2 };
  check(!lightmapPadding(border, new Uint8Array(6)), 'Empty coverage needs probes');
  rejects(() => lightmapPadding(border, new Uint8Array(5)), 'invalid mask');
  const padded = lightmapPadding(border, new Uint8Array([0, 0, 1, 1, 0, 0]));
  check(padded.join() === '3,2,2,3,3,2', 'Gutter crossed a row boundary');
  const options = { size: 32, density: 8, maxMip: 2 };
  const full = packLightmapAtlas(['e', 'd', 'c', 'b', 'a'].map(k => make(k)), options);
  check(full.mapped === 4 && full.allocated === 1024 && full.pageBytes === 10752
    && full.placements.get('e').bindings[0].tile === 'full', 'Full atlas fallback');
  verifyIsolation(full);
  const fallback = packLightmapAtlas([make('small', matrix(0.01, 0.01)), make('flat', matrix(0)),
    make('large', matrix(40)), { ...make('limit'), geometry: { indexCount: 400000 } }]);
  check(!fallback.pageBytes && !fallback.mapped && !fallback.placements.get('limit').geometry, 'Empty page');
  for (const [key, reason] of [['small', 'tiny'], ['flat', 'collapsed'], ['large', 'oversize']]) {
    check(fallback.placements.get(key).bindings[0].tile === reason, 'Unexpected fallback ' + key);
  }
  rejects(() => packLightmapAtlas([make('dup'), make('dup')]), 'duplicate receiver');
  rejects(() => packLightmapAtlas([make('bad', matrix(NaN))]), 'nonfinite transform');
  for (const settings of [{ size: 63 }, { size: 16, maxMip: 3 }, { density: 0 }, { density: Infinity }]) {
    rejects(() => packLightmapAtlas([], settings), 'atlas settings');
  }
}
