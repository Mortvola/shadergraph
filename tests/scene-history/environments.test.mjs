/* global fetch, FormData, Blob */
import { brdfBytes, environmentLimits, radianceBytes } from '../../src/Environment/EnvironmentMemory.ts';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { env } from 'node:process';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { lightingBaselineInput, roomBaselineInput } from '../performance/editor-reads.mjs';
import { timeDecode } from '../performance/environment-timing.mjs';
import { omitFont, runBrowser } from '../browser.mjs';
import {
  compassPanorama, constantPanorama, directionPanorama, panorama, seamPanorama,
} from '../rendering/fixtures/radiance.mjs';
import { readSceneEnvironment } from '../../src/Properties/SceneEnvironment.ts';
import { radianceLimits, validateRadiance } from '../../src/Environment/Radiance.ts';

const { HISTORY_TEST_ORIGIN: origin, GAME_SERVER_DIR: server, TEST_UPLOADS_DIR: uploads } = env;
assert(origin && server && uploads, 'Run npm run test:environments');
const { Client } = createRequire(join(server, 'package.json'))('pg');

async function request(method, path, data, expected) {
  const headers = { Accept: 'application/json' };
  const form = data instanceof FormData;
  if (!form) headers['Content-Type'] = 'application/json';
  const response = await fetch(origin + '/api/' + path, {
    method, headers, body: form ? data : JSON.stringify(data),
  });
  if (expected ? response.status !== expected : !response.ok) {
    assert.fail(`${method} ${path} returned ${response.status} ${(await response.text()).slice(0, 400)}`);
  }
  if (expected) {
    await response.body?.cancel();
    return;
  }
  if (path.endsWith('/file')) return new Uint8Array(await response.arrayBuffer());
  const text = await response.text();
  return text && JSON.parse(text);
}

function upload(parent, bytes, expected, filename = 'Studio.hdr', type = 'environments') {
  const form = new FormData();
  form.append('file', new Blob([bytes]), filename);
  return request('POST', type + '?parentId=' + parent, form, expected);
}

async function files() {
  try {
    return await readdir(join(uploads, 'environments'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

test('the server validates with the same versioned Radiance implementation as the editor', async () => {
  const validator = await readFile(join(server, 'app/services/Radiance.ts'));
  assert.deepEqual(validator, await readFile('src/Environment/Radiance.ts'));
});

test('lighting preset controls capture, manage, preview and apply authored scene lights', async () => {
  const { id, rootFolder } = await request('POST', 'projects');
  const scene = await request('POST', 'scenes?parentId=' + rootFolder, { name: 'Lights' });
  const other = await request('POST', 'scenes?parentId=' + rootFolder, { name: 'Other' });
  await runBrowser('tests/inspector/lighting-presets.jsx', ({ evaluate }) =>
    evaluate(`window.verifyLightingPresets(${id}, ${scene.itemId}, ${other.itemId})`), [omitFont], 'es', origin);
});

test('reject invalid uploads and roll back a failed folder association without leaving files', async () => {
  const { rootFolder } = await request('POST', 'projects');
  const bytes = compassPanorama();
  await request('POST', 'environments?parentId=' + rootFolder, {}, 422);
  await upload(rootFolder, bytes.subarray(0, -1), 422);
  await upload(rootFolder, panorama(2, [255, 0, 0, 255, 0, 0, 0, 0]), 422);
  await upload(rootFolder, bytes, 422, 'Studio.png');
  await upload(rootFolder, new Uint8Array(radianceLimits.fileBytes + 1), 422);
  await upload(rootFolder + 'x', bytes, 422);
  await upload(2147483647, bytes, 422);
  await request('POST', 'folders/item', { parentId: rootFolder, type: 'environment', itemId: 1, name: 'fake' }, 422);
  assert.deepEqual(await request('GET', 'folders/' + rootFolder), []);
  assert.deepEqual(await files(), []);
});

test('import, reopen, move, rename, reference protection and cleanup', async t => {
  const db = new Client({ host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER, database: env.DB_DATABASE });
  await db.connect();
  t.after(() => db.end());
  const { rootFolder, id: projectId } = await request('POST', 'projects');
  const folder = await request('POST', 'folders', { parentId: rootFolder, name: 'Light' });
  const bytes = compassPanorama();
  const item = await upload(folder.id, bytes);
  assert.equal(item.type, 'environment');
  assert.equal(item.parentId, folder.id);
  assert.deepEqual(await request('GET', 'folders/' + folder.id), [item]);
  const id = item.itemId;
  const path = 'environments/' + id;
  const metadata = { id, projectId, name: 'Studio.hdr', width: 16, height: 8, importerVersion: 1, revision: 1 };
  assert.deepEqual(await request('GET', path), metadata);
  assert.deepEqual(await request('GET', path + '/file'), bytes);
  assert.equal((await files()).length, 1);
  await upload(item.id, bytes, 422);
  await request('PATCH', path, { name: 'x', revision: 4, filename: 'other.hdr' }, 422);
  await request('PATCH', path, { name: '  ' }, 422);
  await request('PATCH', path, { name: 'Evening' });
  assert.equal((await request('GET', 'folders/' + folder.id))[0].name, 'Evening');
  const entry = 'folders/' + item.id;
  await request('PATCH', entry, { parentId: rootFolder, name: 'Day' });
  assert.deepEqual(await request('GET', path), { ...metadata, name: 'Day' });
  const other = await request('POST', 'projects');
  await request('PATCH', entry, { parentId: other.rootFolder }, 422);

  const scene = await request('POST', 'scenes?parentId=' + rootFolder, { name: 'Room' });
  const assign = value => db.query('UPDATE scenes SET environment_id = $1 WHERE id = $2', [value, scene.itemId]);
  const scenePath = 'scenes/' + scene.itemId;
  const patch = (environment, expectedRevision, status) => request('PATCH', scenePath + '/environment',
    { environment, expectedRevision }, status);
  const initial = await request('GET', scenePath);
  const defaults = readSceneEnvironment({}).environment;
  assert.deepEqual(initial.environment, defaults);
  assert.equal(initial.environmentRevision, 0);
  assert.equal('environmentId' in initial, false);
  const environment = { ...defaults, assetId: id, intensity: 0, rotation: -Math.PI * 3,
    backgroundMode: 'Environment', backgroundIntensity: 0 };
  const saved = { environment, environmentRevision: 1 };
  assert.deepEqual(await patch(environment, 0), saved);
  const read = async () => {
    const descriptor = await request('GET', scenePath);
    const tree = await request('GET', 'tree-nodes/' + scene.itemId + '/' + initial.rootNodeId);
    assert.equal(descriptor.defaultCameraRevision, 0);
    assert.deepEqual(readSceneEnvironment(tree), readSceneEnvironment(descriptor));
    return readSceneEnvironment(descriptor);
  };
  assert.deepEqual(await read(), saved);
  const rowVersion = async () => (await db.query('SELECT xmin FROM scenes WHERE id = $1', [scene.itemId])).rows[0].xmin;
  const before = await rowVersion();
  assert.deepEqual(await patch(environment, 1), saved);
  assert.equal(await rowVersion(), before, 'No-op rewrote scene');
  await patch(defaults, 0, 409);
  await request('DELETE', path, undefined, 409);
  await request('DELETE', entry, undefined, 409);
  assert.deepEqual(await request('GET', path + '/file'), bytes);
  assert.deepEqual(await patch(defaults, 1), { environment: defaults, environmentRevision: 2 });
  assert.deepEqual(await read(), { environment: defaults, environmentRevision: 2 });
  await request('DELETE', entry);
  await request('GET', path, undefined, 404);
  await request('GET', path + '/file', undefined, 404);
  await assert.rejects(assign(id), { code: '23503' });
  const second = await upload(folder.id, bytes, undefined, 'Second.HDR');
  await request('DELETE', 'environments/' + second.itemId);
  assert.deepEqual(await request('GET', 'folders/' + folder.id), []);
  for (let i = 0; i < 50 && (await files()).length; i++) await delay(50);
  assert.deepEqual(await files(), []);
  assert.deepEqual((await db.query('SELECT id FROM environments')).rows, []);
});

test('scene environment validates ownership and snapshot shape and serializes competing edits', async () => {
  const { rootFolder } = await request('POST', 'projects');
  const other = await request('POST', 'projects');
  const foreign = await upload(other.rootFolder, compassPanorama());
  const folder = await request('POST', 'folders', { parentId: rootFolder, name: 'Rooms' });
  const scene = await request('POST', 'scenes?parentId=' + folder.id, { name: 'Studio' });
  const path = 'scenes/' + scene.itemId;
  const endpoint = path + '/environment';
  const { environment } = readSceneEnvironment({});
  const update = { environment, expectedRevision: 0 };
  for (const invalid of [
    { assetId: foreign.itemId }, { assetId: 2147483647 }, { assetId: 0 }, { assetId: '1' },
    { intensity: -1 }, { intensity: 1e39 }, { rotation: '90' }, { rotation: null },
    { backgroundMode: 'Unknown' }, { backgroundIntensity: undefined }, { backgroundIntensity: null },
    { backgroundIntensity: -1 }, { backgroundIntensity: 1e39 }, { backgroundIntensity: '1' },
    { assetId: undefined }, { exposure: 1 },
  ]) {
    await request('PATCH', endpoint, { ...update, environment: { ...environment, ...invalid } }, 422);
  }
  for (const invalid of [{ environment }, { ...update, expectedRevision: '0' }, { ...update, extra: 0 }]) {
    await request('PATCH', endpoint, invalid, 422);
  }
  await request('PATCH', 'scenes/2147483647/environment', update, 404);
  await request('PATCH', 'scenes/1x/environment', update, 422);
  assert.deepEqual(readSceneEnvironment(await request('GET', path)), { environment, environmentRevision: 0 });

  const edits = [Math.PI, Math.E].map(backgroundIntensity => ({ ...environment, backgroundIntensity }));
  const responses = await Promise.all(edits.map(value => fetch(origin + '/api/' + endpoint, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...update, environment: value }),
  })));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const winner = responses.findIndex(r => r.ok);
  const expected = { environment: edits[winner], environmentRevision: 1 };
  assert.deepEqual(await responses[winner].json(), expected);
  assert.deepEqual(readSceneEnvironment(await request('GET', path)), expected);

  const db = new Client({ host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER, database: env.DB_DATABASE });
  await db.connect();
  try {
    await db.query('UPDATE folder_items SET type = $1 WHERE id = $2', ['tree-node', scene.id]);
    await request('PATCH', endpoint, { ...update, expectedRevision: 1 }, 422);
  } finally {
    await db.end();
  }
  await request('DELETE', 'environments/' + foreign.itemId);
  for (let i = 0; i < 50 && (await files()).length; i++) await delay(50);
  assert.deepEqual(await files(), []);
});

test('copying source bytes into another project creates independent assets and files', async () => {
  const original = await request('POST', 'projects');
  const other = await request('POST', 'projects');
  const first = await upload(original.rootFolder, compassPanorama());
  const path = 'environments/' + first.itemId;
  const bytes = await request('GET', path + '/file');
  const [filename] = await files();
  const copy = await upload(other.rootFolder, bytes);
  const target = 'environments/' + copy.itemId;
  assert.notEqual(first.itemId, copy.itemId);
  assert.notEqual(first.id, copy.id);
  assert.equal((await files()).length, 2);
  await request('PATCH', target, { name: 'Copy' });
  assert.deepEqual(await request('GET', 'folders/' + original.rootFolder), [first]);
  assert.deepEqual(await request('GET', target), {
    ...await request('GET', path), projectId: other.id, name: 'Copy', id: copy.itemId,
  });
  // Copy the authored snapshot within a project and across projects. A fresh
  // destination owns its revision and must use its own HDR asset ID.
  const settings = { ...readSceneEnvironment({}).environment, assetId: first.itemId,
    backgroundMode: 'Environment', backgroundIntensity: 0.375, intensity: 2, rotation: 0.75 };
  async function createScene(parent, environment) {
    const scene = await request('POST', 'scenes?parentId=' + parent, { name: 'Study' });
    const url = 'scenes/' + scene.itemId;
    await request('PATCH', url + '/environment', { environment, expectedRevision: 0 });
    const saved = await request('GET', url);
    assert.deepEqual(saved.environment, environment);
    return { url, saved };
  }
  const source = await createScene(original.rootFolder, settings);
  const duplicate = await createScene(original.rootFolder, source.saved.environment);
  const remapped = await createScene(other.rootFolder, { ...source.saved.environment, assetId: copy.itemId });
  for (const { url, saved } of [source, duplicate, remapped]) {
    const cleared = { ...saved.environment, assetId: null };
    await request('PATCH', url + '/environment', { environment: cleared, expectedRevision: 1 });
    assert.deepEqual((await request('GET', url)).environment, cleared);
  }
  await request('DELETE', path);
  for (let i = 0; i < 50 && (await files()).includes(filename); i++) await delay(50);
  assert.equal((await files()).includes(filename), false);
  assert.deepEqual(await request('GET', target + '/file'), bytes);
  await request('DELETE', target);
  for (let i = 0; i < 50 && (await files()).length; i++) await delay(50);
  assert.deepEqual(await files(), []);
});

test('existing texture and model uploads still use their own storage and retrieval paths', async () => {
  const { rootFolder } = await request('POST', 'projects');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  for (const [type, filename, suffix] of [['texture', 'sample.png', '/file'], ['model', 'sample.fbx', '']]) {
    const source = type === 'model' ? await readFile('tests/rendering/fixtures/fold.fbx')
      : Buffer.from(png, 'base64');
    const item = await upload(rootFolder, source, undefined, filename, type + 's');
    assert.equal(item.type, type);
    const path = type + 's/' + item.itemId;
    const response = await fetch(origin + '/api/' + path + suffix);
    assert.equal(response.status, 200);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(source));
    await request('DELETE', path);
  }
  assert.deepEqual(await request('GET', 'folders/' + rootFolder), []);
});

test('editor imports an HDR panorama and manages its metadata across project reopen', async () => {
  const { id, rootFolder } = await request('POST', 'projects');
  await request('POST', 'folders', { parentId: rootFolder, name: 'Lighting' });
  const bytes = JSON.stringify([...compassPanorama()]);
  const asset = await runBrowser('tests/inspector/environment.jsx', ({ evaluate }) =>
    evaluate(`window.verifyEnvironment(${id}, ${bytes})`), [omitFont], 'es', origin);
  await request('GET', 'environments/' + asset, undefined, 404);
});

test('WebGPU environment consumers share the HDR download and rebuild on a replacement device', async () => {
  const { rootFolder } = await request('POST', 'projects');
  const { itemId } = await upload(rootFolder, compassPanorama());
  try {
    await runBrowser('tests/rendering/environment-source.mjs', ({ evaluate }) =>
      evaluate(`window.verifyEnvironmentSource(${itemId})`), [omitFont], 'es', origin);
  } finally {
    await request('DELETE', 'environments/' + itemId);
  }
});

test('HDR cubemaps preserve world directions, seams and radiance within the GPU budget', async () => {
  const { rootFolder } = await request('POST', 'projects');
  const assets = [];
  try {
    const patch = Array.from({ length: 32 * 16 }, (_, i) =>
      [7, 8].includes(Math.floor(i / 32)) && [0, 31].includes(i % 32) ? [128, 16, 32, 135] : [0, 0, 0, 0]);
    for (const source of [compassPanorama(), directionPanorama(), seamPanorama(),
      constantPanorama(1024), constantPanorama(2048), constantPanorama(2048),
      panorama(4, Array(32).fill(0)), panorama(4, Array(8).fill([128, 128, 128, 129]).flat()),
      panorama(32, patch.flat())]) {
      const { itemId } = await upload(rootFolder, source);
      assets.push(await request('GET', 'environments/' + itemId));
    }
    const quality = await runBrowser('tests/rendering/environment-cube.mjs', ({ evaluate }) =>
      evaluate(`window.verifyCubes(${JSON.stringify(assets)})`), [omitFont], 'es', origin);
    if (env.HDR_QUALITY_REPORT) await writeFile(env.HDR_QUALITY_REPORT, JSON.stringify(quality, null, 2) + '\n');
  } finally {
    for (const asset of assets) await request('DELETE', 'environments/' + asset.id);
  }
});

test('switching HDR previews across projects releases GPU resources and stops idle draws', async () => {
  const projects = [];
  const sources = [constantPanorama(1024), constantPanorama(2048)];
  if (env.HDR_FILE) sources.push(await readFile(env.HDR_FILE));
  for (const source of sources) {
    const { id, rootFolder } = await request('POST', 'projects');
    const item = await upload(rootFolder, source);
    projects.push({ id, asset: item.itemId });
  }
  try {
    const result = await runBrowser('tests/performance/environments.jsx', async ({ evaluate, product }) => ({
      product,
      sources: sources.map(source => ({
        bytes: source.length, sha256: createHash('sha256').update(source).digest('hex'),
      })),
      ...await evaluate(`window.measureEnvironments(${JSON.stringify(projects)})`),
    }), [omitFont, timeDecode], 'es', origin);
    if (env.HDR_REPORT) await writeFile(env.HDR_REPORT, JSON.stringify(result, null, 2) + '\n');
  } finally {
    for (const project of projects) await request('DELETE', 'environments/' + project.asset);
  }
});

test('shared BRDF table matches the CPU reference and retires on device replacement', async () => {
  const result = await runBrowser('tests/rendering/brdf-table.mjs', async ({ evaluate, product }) => ({
    product, ...await evaluate('window.verifyBrdf()'),
  }), [omitFont], 'es');
  if (env.BRDF_REPORT) await writeFile(env.BRDF_REPORT, JSON.stringify(result, null, 2) + '\n');
});

test('scene Inspector edits, previews and replays persisted environment settings', async () => {
  const { id, rootFolder } = await request('POST', 'projects');
  const scene = await request('POST', 'scenes?parentId=' + rootFolder, { name: 'Studio' });
  await request('POST', 'scenes?parentId=' + rootFolder, { name: 'Inactive' });
  const asset = await upload(rootFolder, compassPanorama());
  await runBrowser('tests/inspector/scene-environment.jsx', ({ evaluate }) =>
    evaluate(`window.verifySceneEnvironment(${id}, ${scene.itemId}, ${asset.itemId})`), [omitFont], 'es', origin);
});

test('active scenes share HDR resources and isolate live settings through playback and device loss', async () => {
  const { id, rootFolder } = await request('POST', 'projects');
  const scene = await request('POST', 'scenes?parentId=' + rootFolder, { name: 'Live' });
  const first = await upload(rootFolder, directionPanorama());
  const second = await upload(rootFolder, seamPanorama());
  const constant = await upload(rootFolder, constantPanorama(1024), undefined, 'Constant.hdr');
  const args = [id, scene.itemId, first.itemId, second.itemId, constant.itemId];
  await runBrowser('tests/rendering/scene-environment.mjs', ({ evaluate }) =>
    evaluate(`window.verifyRuntime(...${JSON.stringify(args)})`), [omitFont], 'es', origin);
});

test('manual reflection probes survive edits and release across project and device changes', async () => {
  const fixture = async () => {
    const { id, rootFolder } = await request('POST', 'projects');
    const scene = await request('POST', 'scenes?parentId=' + rootFolder, { name: 'Probe' });
    return { ids: [id, scene.itemId], rootFolder };
  };
  const first = await fixture();
  const second = await fixture();
  const hdr = await upload(first.rootFolder, directionPanorama());
  const args = [first.ids, second.ids, hdr.itemId];
  await runBrowser('tests/rendering/probe-lifecycle.mjs', ({ evaluate }) =>
    evaluate(`window.verifyProbes(...${JSON.stringify(args)})`), [omitFont], 'es', origin);
});

test('R1 input hashes ignore only untouched scene environment defaults', () => {
  const legacy = { id: 1, defaultCameraRevision: 3 };
  const defaults = readSceneEnvironment({});
  const encode = value => Buffer.from(JSON.stringify(value));
  const body = encode({ ...legacy, ...defaults });
  assert.equal(roomBaselineInput('/api/materials/1', body), body);
  for (const path of ['/api/scenes/1', '/api/tree-nodes/1/-1']) {
    assert.deepEqual(roomBaselineInput(path, body), encode(legacy));
    for (const change of [
      { environmentRevision: 1 }, { environmentRevision: undefined },
      { environment: { ...defaults.environment, assetId: 42 } },
      { environment: { ...defaults.environment, intensity: 0 } },
      { environment: { ...defaults.environment, rotation: 1 } },
      { environment: { ...defaults.environment, extra: 0 } },
      { environment: { ...defaults.environment, backgroundMode: 'Environment' } },
      { environment: { ...defaults.environment, backgroundIntensity: 0 } },
    ]) {
      const changed = encode({ ...legacy, ...defaults, ...change });
      assert.equal(roomBaselineInput(path, changed), changed);
    }
  }
});

test('lighting hashes remove only the new default brightness from scene and tree responses', () => {
  const encode = value => Buffer.from(JSON.stringify(value));
  const old = { environment: { assetId: 4, intensity: 0.12, rotation: 1, backgroundMode: 'Default' },
    environmentRevision: 7 };
  const body = changes => encode({ ...old, environment: { ...old.environment, backgroundIntensity: 1, ...changes } });
  for (const path of ['/api/scenes/1', '/api/tree-nodes/1/-1']) {
    assert.deepEqual(lightingBaselineInput(path, body()), encode(old));
    for (const change of [{ backgroundIntensity: 0 }, { backgroundMode: 'Environment' }]) {
      const changed = body(change);
      assert.equal(lightingBaselineInput(path, changed), changed);
    }
  }
  assert.deepEqual(lightingBaselineInput('/api/materials/1', body()), body());
});

test('older hashes ignore only untouched probe and lighting preset defaults', () => {
  const defaults = readSceneEnvironment({});
  const encode = probe => Buffer.from(JSON.stringify({ ...defaults, ...probe }));
  for (const hash of [roomBaselineInput, lightingBaselineInput]) {
    for (const path of ['/api/scenes/1', '/api/tree-nodes/1/-1']) {
      const original = hash(path, encode({}));
      assert.deepEqual(hash(path, encode({ lightingPresets: [], lightingPresetsRevision: 0 })), original);
      assert.notDeepEqual(hash(path, encode({ lightingPresets: [], lightingPresetsRevision: 1 })), original);
      assert.notDeepEqual(hash(path, encode({ lightingPresets: [{}], lightingPresetsRevision: 0 })), original);
      assert.deepEqual(hash(path, encode({ activeProbe: null, activeProbeRevision: 0 })), original);
      assert.notDeepEqual(hash(path, encode({ activeProbe: null, activeProbeRevision: 1 })), original);
      assert.notDeepEqual(hash(path, encode({ activeProbe: { instancePath: [], nodeId: null },
        activeProbeRevision: 0 })), original);
    }
  }
});

test('scene environment playback has bounded uploads and releases resources across projects', async t => {
  const source = env.HDR_FILE ? await readFile(env.HDR_FILE) : constantPanorama(2048);
  const fixtures = [];
  const defaults = readSceneEnvironment({}).environment;
  for (const name of ['Main', 'Other']) {
    const { id, rootFolder } = await request('POST', 'projects');
    const { itemId: sceneId } = await request('POST', 'scenes?parentId=' + rootFolder, { name });
    const { itemId: asset } = await upload(rootFolder, source);
    if (name === 'Main') {
      const { itemId: alternate } = await upload(rootFolder, constantPanorama(1024), undefined, 'Alternate.hdr');
      fixtures.push({ id, sceneId, asset, alternate });
    } else {
      await request('PATCH', 'scenes/' + sceneId + '/environment', {
        environment: { ...defaults, assetId: asset, backgroundMode: 'Environment', backgroundIntensity: 0.25 },
        expectedRevision: 0,
      });
      fixtures.push({ id, sceneId, asset });
    }
  }
  const frames = env.SCENE_HDR_REPORT ? 180 : 6;
  const result = await runBrowser('tests/performance/scene-environments.mjs', async ({ evaluate, product }) => ({
    product, sourceBytes: source.length, sha256: createHash('sha256').update(source).digest('hex'),
    ...await evaluate(`window.measureSceneEnvironments(${JSON.stringify(fixtures)}, ${frames})`),
  }), [omitFont], 'es', origin);
  assert.equal(result.usage.allocatedBytes, brdfBytes);
  assert.equal(result.usage.residentBytes, brdfBytes);
  const { width, height } = validateRadiance(source);
  const sourceCube = radianceBytes(Math.ceil(width / 4));
  const alternateCube = radianceBytes(256);
  const diffuse = 32 ** 2 * 6 * 8;
  const scratch = 32 ** 2 * 6 * 32;
  // Initial load, three swaps out and back, then four fully drained reopens.
  assert.equal(result.retiring.length, 11);
  t.diagnostic('Retiring bytes before each cube build ' + result.retiring.join(', '));
  const peaks = result.retiring.map((bytes, i) => {
    const swapping = i >= 1 && i <= 6;
    const alternate = swapping && i % 2 === 1;
    const previous = alternate ? sourceCube : alternateCube;
    assert.ok(bytes === 0 || (swapping && bytes === previous + diffuse), 'Unexpected retiring bytes ' + bytes);
    const build = alternate ? 4 * 1024 ** 2 + alternateCube : width * height * 8 + sourceCube;
    return brdfBytes + bytes + build + diffuse + scratch;
  });
  assert.equal(result.usage.peakBytes, Math.max(...peaks));
  assert.ok(result.usage.peakBytes <= environmentLimits.peakBytes);
  if (env.SCENE_HDR_REPORT) {
    const { captures, ...report } = result;
    for (const [name, url] of Object.entries(captures)) {
      await writeFile(env.SCENE_HDR_REPORT + '.' + name + '.webp', Buffer.from(url.split(',')[1], 'base64'));
    }
    await writeFile(env.SCENE_HDR_REPORT, JSON.stringify(report, null, 2) + '\n');
  }
});

test('linear diffuse and specular match material, camera and shadow references', async () => {
  const report = await runBrowser('tests/rendering/diffuse-linear.mjs', ({ evaluate }) =>
    evaluate('window.verifyLinearDiffuse()'), [omitFont], 'es', origin);
  if (env.LIGHTING_REPORT) await writeFile(env.LIGHTING_REPORT, JSON.stringify(report, null, 2) + '\n');
});
