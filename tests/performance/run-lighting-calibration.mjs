import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { roomFingerprints } from './room-fingerprints.mjs';

const output = argv[2];
assert(output, 'Supply the directory containing base/report.json');
const base = JSON.parse(await readFile(join(output, 'base/report.json'), 'utf8'));
const { scene, project, root } = base.audit.copy;
assert.equal(project, 21);
assert.equal(scene, 260);
const projects = await roomFingerprints();
assert.deepEqual(projects, base.projects, 'Repeat the calibration copy audit first');
const tree = await (await globalThis.fetch('http://localhost:3000/api/tree-nodes/' + scene + '/' + root,
  { redirect: 'error' })).json();
const lights = tree.components.filter(c => c.type === 'Light').map(({ sceneObjectId, props }) => ({
  name: tree.objects.find(o => o.id === sceneObjectId).name, props,
  transform: tree.components.find(c => c.sceneObjectId === sceneObjectId && c.type === 'Transform').props,
}));
assert.equal(lights.length, 22);
assert.deepEqual(lights.filter(l => l.transform.enabled !== false).map(l => l.name).sort(),
  [...base.baseline.lights].sort());
// The only inverse-square point in this fixture is the diagnostic bulb.
// Bound its near-field response in the test build without changing the editor.
const nearField = {
  name: 'calibration-radius', enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/shaders/deferredCombine.ts')) return;
    const target = 'let falloff = pointLight.attConstant + pointLight.attLinear * distance\n' +
      '      + pointLight.attQuadratic * distance * distance;';
    assert.equal(code.split(target).length, 2);
    return code.replace(target, target.replace('let falloff', 'var falloff') + `
    if (pointLight.attConstant == 0.0 && pointLight.attLinear == 0.0 && pointLight.attQuadratic == 1.0) {
      falloff = max(falloff, 0.0025);
    }`);
  },
};
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
const studies = {};
try {
  for (const mode of ['original', 'clean']) {
    studies[mode] = await runBrowser('tests/performance/lighting-calibration.mjs', async ({ evaluate, product }) => {
      const { keys, ...result } = await evaluate(`window.lightingCalibration(${mode === 'clean'})`);
      assert.deepEqual(result.cameras, base.baseline.cameras);
      const hashes = {};
      for (const key of keys) {
        const url = await evaluate(`window.calibrationImages["${key}"]`);
        const bytes = Buffer.from(url.split(',')[1], 'base64');
        hashes[key] = createHash('sha256').update(bytes).digest('hex');
        if (mode === 'original' && /^saved-[123]$/.test(key)) {
          assert.equal(hashes[key], base.baseline.captures['archive-' + key.at(-1)]);
        }
        await writeFile(join(output, mode + '-' + key + '.webp'), bytes);
      }
      return { product, ...result, hashes };
    }, [omitFont, nearField], 'es', 'http://127.0.0.1:' + server.address().port);
    await writeFile(join(output, mode + '.json'), JSON.stringify(studies[mode]));
  }
} finally {
  server.close();
  assert.deepEqual(await roomFingerprints(), projects, 'Room projects changed');
}
await writeFile(join(output, 'report.json'), JSON.stringify({ base, lights, studies }, null, 2) + '\n');
await copyFile('tests/performance/lighting-calibration.html', join(output, 'index.html'));
