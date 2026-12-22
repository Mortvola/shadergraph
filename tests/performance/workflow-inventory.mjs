/* global fetch, performance */
import assert from 'node:assert/strict';
import console from 'node:console';

const times = { dependencies: [], 'unused-assets': [] };
let summary;
for (let i = 0; i < 6; i++) {
  const paths = Object.keys(times);
  for (const path of i % 2 ? paths.reverse() : paths) {
    const start = performance.now();
    const response = await fetch('http://localhost:3000/api/projects/14/'+path,{ redirect: 'error' });
    assert(response.ok);
    const data = await response.json();
    times[path].push(+(performance.now()-start).toFixed(2));
    assert(data.complete);
    if (path === 'unused-assets') {
      assert.deepEqual(data.items,[]);
      continue;
    }
    const { assets, links } = data;
    const incoming = key => links.filter(link => link.target === key);
    const surface = incoming('texture:85');
    assert.equal(surface.length,1);
    const materials = incoming('shader:35').filter(link => link.owner.startsWith('material:'));
    const example = materials.find(link => link.owner === 'material:65');
    assert(example);
    const chain = [example.owner,example.target,surface[0].target].map(key =>
      ({ key, path: assets.find(asset => asset.key === key).paths[0].path }));
    const result = { assets: assets.length, links: links.length, materials: materials.length,
      chain, fields: [example.field,surface[0].field], protectedBy: surface[0].owner, eligible: 0 };
    assert(assets.some(asset => asset.key === 'scene:252'));
    summary ??= result;
    assert.deepEqual(result,summary);
  }
}
console.log(JSON.stringify({ ...summary, times },null,2));
