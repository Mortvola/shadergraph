import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';
import { runBrowser, omitFont } from '../../browser.mjs';
import { editorReads } from '../../performance/editor-reads.mjs';

const { values } = parseArgs({ options: {
  frames: { type: 'string' }, verify: { type: 'boolean' },
  capture: { type: 'string' }, project: { type: 'string' }, export: { type: 'string' },
} });
const frames = Number(values.frames ?? 0);
assert(Number.isSafeInteger(frames) && frames >= 0);
const id = Number(values.project ?? 0);
assert(Number.isSafeInteger(id) && id >= 0 && !(id && values.export));
const server = id ? editorReads().listen(0, '127.0.0.1') : null;
if (server) await once(server, 'listening');
try {
  await runBrowser('tests/rendering/finishes/visual.mjs', async ({ evaluate }) => {
    const args = [id, Boolean(values.export), frames];
    const result = await evaluate('window.runFinishes(...' + JSON.stringify(args) + ')');
    async function save(folder, file, expression) {
      const data = await evaluate(expression);
      await writeFile(join(folder, file), Buffer.from(data.split(',')[1], 'base64'));
    }
    if (values.capture || values.verify) {
      if (values.capture) await mkdir(values.capture, { recursive: true });
      for (const key of ['duet', 'piano', 'walnut', 'moving']) {
        const url = await evaluate('window.finishImages.' + key);
        const bytes = Buffer.from(url.split(',')[1], 'base64');
        if (values.capture) await writeFile(join(values.capture, key + '.webp'), bytes);
        if (values.verify) {
          const file = new URL('../../../docs/rendering-comparisons/finishes-' + key + '.webp', import.meta.url);
          assert(bytes.equals(await readFile(file)), 'Changed finish capture ' + key);
        }
      }
    }
    if (values.export) {
      await mkdir(values.export, { recursive: true });
      const assets = await evaluate('window.labAssets');
      await writeFile(join(values.export, 'lab.json'), JSON.stringify(assets, null, 2));
      for (const key of Object.keys(assets.ids)) await save(values.export, key + '.png', 'window.' + key);
    }
    for (const [name, pixels] of Object.entries(result.counts)) assert(pixels > 10, name + ' had no visible effect');
    console.log(JSON.stringify(result, null, 2));
  }, [omitFont], 'es', server ? 'http://127.0.0.1:' + server.address().port : undefined);
} finally {
  server?.close();
}
