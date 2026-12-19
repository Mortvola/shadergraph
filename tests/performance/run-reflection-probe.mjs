import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads, lightingBaselineInput } from './editor-reads.mjs';

// Instrument only this isolated build. Keep the production shader, pass and viewport untouched.
function replace(code, target, replacement) {
  assert.equal(code.split(target).length, 2, 'Expected one occurrence of ' + target);
  return code.replace(target, replacement);
}
const experiment = {
  name: 'reflection-probe-study', enforce: 'pre',
  transform(code, id) {
    if (id.endsWith('/Renderer/ProbeCapture.ts')) {
      code = replace(code, 'await combine.prepareCapture(!!binding);', `
        const start = performance.now();
        await combine.prepareCapture(!!binding);
        window.probeTimes.prepare = performance.now() - start;`);
      code = replace(code, 'const up = axis', 'const host = performance.now(); const up = axis');
      // Insert a fence only in this build to separate capture from GGX timing.
      code = replace(code, 'return cube;', `
        window.probeTimes.submitted = performance.now();
        await device.queue.onSubmittedWorkDone();
        window.probeTimes.captured = performance.now();
        return cube;`);
      return replace(code, 'geometry.discardPending();', `
        window.probeTimes.faces.push(performance.now() - host);
        geometry.discardPending();`);
    }
    if (!id.endsWith('/RenderPasses/CombinePass.ts')) return;
    code = replace(code, 'code: deferredCombineShader(true, capture)',
      'code: capture ? deferredCombineShader(true, true) : window.probeShader(deferredCombineShader(true))');
    code = replace(code, /label: 'Environment lighting',\s*entries: \[/, `
    label: 'Environment lighting',
    entries: [
      ...(window.localCube ? [
        {binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: {viewDimension: 'cube'}},
        {binding: 6, visibility: GPUShaderStage.FRAGMENT, buffer: {type: 'uniform'}},
      ] : []),`);
    return replace(code, /\{\s*binding: 4,\s*resource: binding\.brdf,?\s*\},?/, `
          { binding: 4, resource: binding.brdf },
          ...(window.localCube ? [
            {binding: 5, resource: window.localCube},
            {binding: 6, resource: {buffer: window.probeBox}},
          ] : []),`);
  },
};
const baseline = JSON.parse(await readFile(new URL('./rendering-r2.5.5-room.json', import.meta.url), 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const reads = new Map();
const server = editorReads((path, body) => reads.set(path, sha(lightingBaselineInput(path, body))))
  .listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { project, scene } = baseline;
  const result = await runBrowser('tests/performance/reflection-probe.mjs', async ({ evaluate, product }) => ({
    project, scene, product, ...await evaluate(`window.probeStudy(${project}, ${scene})`),
  }), [omitFont, experiment], 'es', 'http://127.0.0.1:' + server.address().port);
  result.inputSha256 = sha(JSON.stringify([...reads].sort()));
  assert.equal(result.inputSha256, baseline.trials[0].inputSha256);
  console.log(JSON.stringify(result, null, 2));
} finally {
  server.close();
}
