import console from 'node:console';
import { once } from 'node:events';
import { arch, cpus, platform, totalmem } from 'node:os';
import { parseArgs } from 'node:util';
import { editorReads } from './editor-reads.mjs';
import { omitFont, runBrowser } from '../browser.mjs';

const { values, positionals } = parseArgs({
  options: { frames: { type: 'string', default: '41' } },
  allowPositionals: true,
});
const room = positionals.map(Number);
const frames = Number(values.frames);
if (!Number.isSafeInteger(frames) || frames <= 0 ||
    (room.length && (room.length !== 2 || room.some(id => !Number.isSafeInteger(id) || id <= 0)))) {
  throw new Error('Usage: npm run bench:mesh -- [--frames POSITIVE_INTEGER] [PROJECT_ID SCENE_ID]');
}

const server = editorReads();
try {
  let origin;
  if (room.length) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  const result = await runBrowser('tests/performance/mesh.mjs', async ({ evaluate, product, jsVersion }) => ({
    platform: platform(), arch: arch(), cpu: cpus()[0]?.model, memory: totalmem(), product, jsVersion,
    ...await evaluate('window.measureMesh(...' + JSON.stringify([frames, ...room]) + ')'),
  }), [omitFont], 'es', origin);
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (server.listening) server.close();
}
