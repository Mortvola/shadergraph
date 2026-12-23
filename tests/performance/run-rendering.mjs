import { deepStrictEqual } from 'node:assert';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, totalmem } from 'node:os';
import { join } from 'node:path';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads, roomBaselineInput } from './editor-reads.mjs';

const { values, positionals } = parseArgs({
  options: {
    wood: { type: 'boolean' }, surfaces: { type: 'boolean' },
    maps: { type: 'boolean' }, coat: { type: 'boolean' }, verify: { type: 'boolean' },
    frames: { type: 'string', default: '41' }, capture: { type: 'string' },
  },
  allowPositionals: true,
});
const room = positionals.map(Number);
const frames = Number(values.frames);
const variant = values.surfaces ? 'surfaces' : values.wood ? 'wood' : undefined;
if ((variant && !room.length) || (values.wood && values.surfaces) ||
    (values.maps && values.coat) || ((values.maps || values.coat) && room.length) ||
    (room.length && room.length !== 2) ||
    [frames, ...room].some(n => !Number.isSafeInteger(n) || n < 1)) {
  throw new Error('Usage: npm run bench:rendering -- [--frames N] [--capture DIRECTORY] '
    + '[--verify] [--maps | --coat | [--wood | --surfaces] PROJECT_ID SCENE_ID]');
}

async function run(ids, origin) {
  return runBrowser('tests/performance/rendering.mjs', async ({ evaluate, product, jsVersion, page }) => {
    const result = await evaluate('window.renderBaseline(...' + JSON.stringify([frames, ...ids]) + ')');
    if (values.maps || values.coat) {
      await evaluate('new Promise(resolve => setTimeout(resolve, 0))');
      await page('HeapProfiler.collectGarbage');
      result.released = await evaluate('window.bindingLifetime()');
      const { watched, buffers, groups } = result.released;
      if (!watched || buffers || groups) throw new Error('Retained bindings ' + JSON.stringify(result.released));
    }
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
async function baseline() {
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
      deepStrictEqual(lab.controls[key][card], pbr.controls[key][card], 'Changed legacy ' + card);
    }
    if (String(lab.controls[key].spheres) === String(pbr.controls[key].spheres)) throw new Error('Missing PBR');
  }
  if (room.length) {
    const reads = new Map();
    const server = editorReads((url, body) => {
      reads.set(url, createHash('sha256').update(roomBaselineInput(url, body)).digest('hex'));
    });
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      results.room = await run(variant ? [...room, variant] : room, 'http://127.0.0.1:' + server.address().port);
      results.room.inputSha256 = createHash('sha256').update(JSON.stringify([...reads].sort())).digest('hex');
    } finally {
      server.close();
    }
  }
  return results;
}

async function maps() {
  const result = await run([null, null, 'maps']);
  for (const light of ['left', 'right']) {
    const hash = mode => result.images[mode + '-' + light];
    for (const suffix of ['', '-normal']) {
      if (hash('separate' + suffix) !== hash('orm' + suffix)) throw new Error('Packed maps differ ' + light + suffix);
    }
    if (new Set(['plain', 'orm', 'orm-normal'].map(hash)).size !== 3) throw new Error('Missing map response');
  }
  return { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, memory: totalmem(), frames, ...result };
}

async function coat() {
  const result = await run([null, null, 'coat']);
  for (const light of ['left', 'right']) {
    if (result.images['coated-' + light] === result.images['plain-' + light]) throw new Error('Missing coat');
    deepStrictEqual(result.images['plain-' + light], result.images['zero-' + light], 'Disabled coat changed shading');
  }
  deepStrictEqual(result.results.plain.warm, result.results.zero.warm);
  deepStrictEqual(result.results.plain.warm, result.results.coated.warm);
  return { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, systemBytes: totalmem(), frames, ...result };
}

const results = await (values.coat ? coat() : values.maps ? maps() : baseline());
// Exact reference checks are opt-in because capture hashes depend on the adapter and encoder.
if (values.verify) {
  const reference = JSON.parse(await readFile(new URL('./rendering-r1.4.json', import.meta.url), 'utf8'));
  if (values.coat) {
    const coat = JSON.parse(await readFile(new URL('./rendering-r1.5.2-coat.json', import.meta.url), 'utf8'));
    deepStrictEqual(results.images, coat.images, 'Coat captures changed');
    deepStrictEqual(results.memory, reference.standard.memory);
    deepStrictEqual(results.batches, reference.standard.batches);
    for (const light of ['left', 'right']) {
      deepStrictEqual(results.images['plain-' + light], reference.standard.images['standard-' + light]);
    }
  } else if (values.maps) {
    const maps = JSON.parse(await readFile(new URL('./rendering-r1.4-maps.json', import.meta.url), 'utf8'));
    deepStrictEqual(results.images, maps.images, 'Mapped captures changed');
    for (const mode of Object.keys(maps.results)) {
      deepStrictEqual(results.results[mode].warm, { writes: 1, bytes: 4, instanceBytes: 0, editedMaterialWrites: 0 });
      for (const field of ['samples', 'activeTextureBytes', 'geometryBytes', 'instanceBytes']) {
        deepStrictEqual(results.results[mode][field], maps.results[mode][field], mode + ' changed ' + field);
      }
    }
    for (const light of ['left', 'right']) {
      deepStrictEqual(results.images['plain-' + light], reference.standard.images['standard-' + light]);
    }
  } else {
    if (variant) {
      const file = values.surfaces ? './rendering-r1.6.2.json' : './rendering-r1.6.1.json';
      reference.room = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8')).room;
    }
    for (const key of ['lab', 'pbr', 'standard', ...(room.length ? ['room'] : [])]) {
      deepStrictEqual(results[key].warm, { writes: 1, bytes: 4, instanceBytes: 0 });
      for (const field of ['inputSha256', 'cameras', 'images', 'placements', 'materials', 'batches',
        'cold', 'memory', 'controls']) {
        deepStrictEqual(results[key][field], reference[key][field], key + ' changed ' + field);
      }
    }
  }
}
console.log(JSON.stringify(results, null, 2));
