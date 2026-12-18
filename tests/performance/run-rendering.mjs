import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, totalmem } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

const { values, positionals } = parseArgs({
  options: { frames: { type: 'string', default: '41' }, capture: { type: 'string' } },
  allowPositionals: true,
});
const room = positionals.map(Number);
const frames = Number(values.frames);
if ((room.length && room.length !== 2) ||
    [frames, ...room].some(n => !Number.isSafeInteger(n) || n < 1)) {
  throw new Error('Usage: npm run bench:rendering -- [--frames N] [--capture DIRECTORY] [PROJECT_ID SCENE_ID]');
}

async function run(ids, origin) {
  return runBrowser('tests/performance/rendering.mjs', async ({ evaluate, product, jsVersion }) => {
    const result = await evaluate('window.renderBaseline(...' + JSON.stringify([frames, ...ids]) + ')');
    const images = {};
    for (const [name, url] of Object.entries(result.captures)) {
      const bytes = Buffer.from(url.split(',')[1], 'base64');
      images[name] = createHash('sha256').update(bytes).digest('hex');
      if (values.capture) await writeFile(join(values.capture, name + '.webp'), bytes);
    }
    delete result.captures;
    return { product, jsVersion, ...result, images };
  }, [omitFont], 'es', origin);
}

if (values.capture) await mkdir(values.capture, { recursive: true });
const lab = await run([]);
const pbr = await run([null, null, 'pbr']);
const standard = await run([null, null, 'standard']);
const results = {
  platform: platform(), arch: arch(), cpu: cpus()[0]?.model, memory: totalmem(), frames, lab, pbr, standard,
};
for (const key of ['left', 'right']) {
  if (standard.images['standard-' + key] !== pbr.images['pbr-' + key] ||
      JSON.stringify(standard.controls[key]) !== JSON.stringify(pbr.controls[key])) {
    throw new Error('Standard and custom PBR differ under the ' + key + ' light');
  }
  for (const card of ['lit', 'unlit']) {
    if (String(lab.controls[key][card]) !== String(pbr.controls[key][card])) throw new Error('Changed legacy ' + card);
  }
  if (String(lab.controls[key].spheres) === String(pbr.controls[key].spheres)) throw new Error('Missing PBR');
}
if (room.length) {
  const reads = new Map();
  const server = editorReads((url, body) => reads.set(url, createHash('sha256').update(body).digest('hex')));
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    results.room = await run(room, 'http://127.0.0.1:' + server.address().port);
    results.room.inputSha256 = createHash('sha256').update(JSON.stringify([...reads].sort())).digest('hex');
  } finally {
    server.close();
  }
}
console.log(JSON.stringify(results, null, 2));
