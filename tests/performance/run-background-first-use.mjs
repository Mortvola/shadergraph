import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

// Only the experiment build prepares the coated descriptor asynchronously.
// The production control and the renderer shipped to the editor stay lazy.
const experiment = {
  name: 'prepare-background', enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/RenderPasses/CombinePass.ts')) return;
    const sync = 'return gpu.device.createRenderPipeline(pipelineDescriptor);';
    assert(code.includes(sync));
    return code.replace(sync, `
      if (this.preparingBackground && environment) return gpu.device.createRenderPipelineAsync(pipelineDescriptor);
      ${sync}
    }
    async prepareBackground() {
      const lighting = this.environment = new EnvironmentLighting();
      this.preparingBackground = true;
      lighting.coat = await this.createPipeline(false, false, true, lighting);
      this.preparingBackground = false;`);
  },
};
const { project, scene, trials } = JSON.parse(await readFile(argv[2], 'utf8'));
assert([project, scene].every(Number.isSafeInteger));
const results = [];
for (const visible of [false, true]) {
  for (const prepare of [false, true, true, false]) {
    const server = editorReads().listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const result = await runBrowser('tests/performance/rendering.mjs', async ({ evaluate, product }) => ({
        product, visible, ...await evaluate(`window.backgroundFirstUse(${project},${scene},${prepare})`),
      }), prepare ? [omitFont, experiment] : [omitFont], 'es',
      'http://127.0.0.1:' + server.address().port, { visible });
      const { capture, ...row } = result;
      const hash = createHash('sha256').update(Buffer.from(capture.split(',')[1], 'base64')).digest('hex');
      assert.equal(hash, trials[0].images['sky-1']);
      assert.equal(row.sky.pipelines.length, prepare ? 0 : 1);
      results.push(row);
    } finally {
      server.close();
    }
  }
}
console.log(JSON.stringify(results, null, 2));
