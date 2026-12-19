import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runBrowser, omitFont } from '../../browser.mjs';
import { editorReads } from '../../performance/editor-reads.mjs';

const { values } = parseArgs({ options: {
  capture: { type: 'string' }, project: { type: 'string' }, export: { type: 'string' },
} });
const id = Number(values.project ?? 0);
assert(Number.isSafeInteger(id) && id >= 0 && !(id && values.export));
const server = id ? editorReads().listen(0, '127.0.0.1') : null;
if (server) await once(server, 'listening');
try {
  await runBrowser('tests/rendering/finishes/visual.mjs', async ({ evaluate }) => {
    const result = await evaluate('window.runFinishes(' + id + ',' + Boolean(values.export) + ')');
    console.log(result);
    async function save(folder, file, expression) {
      const data = await evaluate(expression);
      await writeFile(join(folder, file), Buffer.from(data.split(',')[1], 'base64'));
    }
    if (values.capture) {
      await mkdir(values.capture, { recursive: true });
      for (const key of ['duet', 'piano', 'walnut', 'moving']) {
        await save(values.capture, key + '.webp', 'window.finishImages.' + key);
      }
    }
    if (values.export) {
      await mkdir(values.export, { recursive: true });
      const assets = await evaluate('window.labAssets');
      await writeFile(join(values.export, 'lab.json'), JSON.stringify(assets, null, 2));
      for (const key of Object.keys(assets.ids)) await save(values.export, key + '.png', 'window.' + key);
    }
    for (const [name, pixels] of Object.entries(result.counts)) assert(pixels > 10, name + ' had no visible effect');
  }, [omitFont], 'es', server ? 'http://127.0.0.1:' + server.address().port : undefined);
} finally {
  server?.close();
}
