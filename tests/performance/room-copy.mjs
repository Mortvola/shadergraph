// Read-only audit for Music Room projects. Resolve every
// reference inside its own project before comparing content across different IDs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import console from 'node:console';
import { parseArgs } from 'node:util';
import { applySurfaces } from './room-surfaces.mjs';
import { applyWoodFinishes } from './room-wood.mjs';

async function read(path) {
  const response = await globalThis.fetch('http://localhost:3000/api/' + path, { redirect: 'error' });
  assert(response.ok, path + ' returned ' + response.status);
  if (path.endsWith('/file')) {
    const bytes = await response.bytes();
    assert(bytes.length, 'Empty texture ' + path);
    return createHash('sha256').update(bytes).digest('hex');
  }
  return response.json();
}

async function snapshot(projectId, wood = false, surfaces = false, diffuse = false) {
  const project = await read('projects/' + projectId);
  assert.deepEqual(await read('projects/' + projectId + '/animation-clips'), []);
  const ids = new Map();
  function record(type, id, name) {
    if (!ids.has(type)) ids.set(type, new Map());
    const table = ids.get(type);
    assert(Number.isSafeInteger(id) && !table.has(id), 'Invalid or duplicate ' + type + ' ' + id);
    table.set(id, name);
  }
  function resolve(type, id) {
    assert(ids.get(type)?.has(id), 'External or missing ' + type + ' ' + id);
    return ids.get(type).get(id);
  }
  const items = [];
  async function folder(id, path) {
    for (const item of await read('folders/' + id)) {
      assert.equal(item.parentId, id);
      record('entry', item.id, item.name);
      if (item.type === 'folder') await folder(item.id, path + item.name + '/');
      else {
        const key = path + (item.type === 'scene' ? 'scene' : item.name);
        record(item.type, item.itemId, key);
        items.push({ ...item, key });
      }
    }
  }
  record('entry', project.rootFolder, 'Root');
  await folder(project.rootFolder, '');
  const assets = {};
  let panorama;
  for (const { type, itemId, key } of items) {
    assert(!Object.hasOwn(assets, key), 'Ambiguous asset ' + key);
    if (type === 'texture') {
      const { name, flipY } = await read('textures/' + itemId);
      assets[key] = { name, flipY, sha256: await read('textures/' + itemId + '/file') };
    } else if (type === 'material') {
      const { name, shaderId, properties } = await read('materials/' + itemId);
      for (const { value } of properties) {
        if (value.dataType === 'texture2D') value.value = resolve('texture', value.value);
        else assert(wood && value.dataType === 'float' && Number.isFinite(value.value));
      }
      assets[key] = { name, properties, shader: resolve('shader', shaderId) };
    } else if (type === 'shader') {
      const { name, descriptor } = await read('shader-descriptors/' + itemId);
      for (const p of descriptor.properties) {
        if (p.dataType === 'texture2D') p.value = resolve('texture', p.value);
        else assert(wood && p.dataType === 'float' && Number.isFinite(p.value));
      }
      assets[key] = { name, descriptor };
    } else if (diffuse && type === 'environment') {
      const asset = await read('environments/' + itemId);
      assert.equal(asset.projectId, projectId);
      panorama = { key, name: asset.name, width: asset.width, height: asset.height,
        importerVersion: asset.importerVersion };
      assert.equal(await read('environments/' + itemId + '/file'),
        'd9581004963990b0e740e26f6468b87903bc2b79c1efd54adfbac985fbf7ec1b');
    } else assert.equal(type, 'scene');
  }
  const sceneId = items.find(i => i.type === 'scene').itemId;
  const scene = await read('scenes/' + sceneId);
  assert.equal(scene.id, sceneId);
  if (diffuse) {
    assert.equal(scene.environment.assetId, items.find(i => i.type === 'environment').itemId);
    if (review) {
      assert.equal(scene.environment.intensity, 0);
      assert.equal(scene.environment.rotation, Math.PI / 4);
    } else assert.ok(scene.environment.intensity > 0);
    assert.equal(scene.environment.backgroundMode, 'Default');
    assert.equal(scene.environment.backgroundIntensity, 1);
  }
  assert.equal(scene.name, items.find(i => i.type === 'scene').name);
  const tree = await read('tree-nodes/' + sceneId + '/' + scene.rootNodeId);
  assert.deepEqual(tree.root, { id: scene.rootNodeId, sceneId });
  assert.deepEqual(tree.defaultCamera, scene.defaultCamera);
  assert.deepEqual(scene.defaultCamera.instancePath, []);
  const objects = new Map(tree.objects.map(o => [o.id, o]));
  assert.equal(objects.size, tree.nodes.length);
  const nodes = tree.nodes.map(({ id, sceneId: owner, sceneObjectId }, index) => {
    assert.equal(owner, sceneId);
    record('node', id, index);
    record('object', sceneObjectId, index);
    return { name: objects.get(sceneObjectId).name, components: {} };
  });
  for (const [i, n] of tree.nodes.entries()) nodes[i].children = n.children.map(id => resolve('node', id));
  for (const { sceneObjectId, type, props } of tree.components) {
    const { components } = nodes[resolve('object', sceneObjectId)];
    assert(!Object.hasOwn(components, type));
    if (type === 'Mesh' || type === 'Cube') props.materialId = resolve('material', props.materialId);
    components[type] = props;
  }
  const camera = resolve('node', scene.defaultCamera.nodeId);
  assert(nodes[camera].components.Camera && nodes[camera].name === 'Reference Photo');
  const calibrated = values.calibrated && projectId === 22;
  const nodeCount = calibrated ? 1302 : review ? 1301 : 1244;
  const counts = Object.fromEntries([...ids].map(([type, table]) => [type, table.size]));
  assert.deepEqual(counts, { ...(diffuse && { environment: 1 }),
    entry: calibrated ? 246 : diffuse ? 243 : surfaces ? 242 : wood ? 226 : 206, scene: 1, texture: 101,
    material: calibrated ? 135 : surfaces ? 132 : wood ? 118 : 100,
    shader: surfaces ? 3 : wood ? 2 : 1, node: nodeCount, object: nodeCount });
  assert.equal(tree.components.length, calibrated ? 2533 : review ? 2531 : 2425);
  if (lighting || review) {
    assert.deepEqual(tree.environment, scene.environment);
    assert.deepEqual(tree.activeProbe, scene.activeProbe);
    assert.deepEqual(scene.activeProbe, calibrated ? { nodeId: 1674643536, instancePath: [] } : null);
    if (calibrated) {
      assert.equal(nodes[resolve('node', scene.activeProbe.nodeId)].name, 'Coffee table reflections');
      assert.equal(project.name, 'The Music Room — Calibrated Night');
      assert.equal(scene.name, project.name);
    }
  }
  return { ids, sceneId, counts, panorama, projectId, rootFolder: project.rootFolder, environment: scene.environment,
    rootNode: scene.rootNodeId, defaultCamera: scene.defaultCamera.nodeId,
    environmentRevision: scene.environmentRevision,
    content: { assets, nodes, camera, root: resolve('node', scene.rootNodeId),
    pointShadowSlots: project.pointShadowSlots } };
}

const { values, positionals } = parseArgs({
  options: { wood: { type: 'boolean' }, surfaces: { type: 'boolean' }, diffuse: { type: 'boolean' },
    calibrated: { type: 'boolean' }, review: { type: 'boolean' }, lighting: { type: 'boolean' } },
  allowPositionals: true,
});
const { lighting } = values;
const review = values.review || values.calibrated;
if (values.calibrated) assert.deepEqual(positionals, ['21', '22']);
if (review) assert(Object.keys(values).length === 1 && positionals.length === 2, 'Use --review SOURCE COPY');
const diffuse = values.diffuse || lighting || review;
const surfaces = values.surfaces || diffuse;
const wood = values.wood || surfaces;
assert(!(values.wood && surfaces), 'Choose a single room variant');
const [original, copy, benchmark, copyReport] = positionals;
assert([original, copy].every(v => Number.isSafeInteger(Number(v)) && Number(v) > 0),
  'Usage: room-copy.mjs [--wood|--surfaces|--diffuse|--lighting|--review] SOURCE COPY [REPORTS]');
if (lighting) assert(!values.diffuse && !values.surfaces && positionals.length === 4,
  'Use --lighting SOURCE COPY SOURCE_REPORT COPY_REPORT');
else if (diffuse) assert(!benchmark && !values.surfaces, 'Use --diffuse with just the PBR and environment project IDs');
const source = await snapshot(Number(original), diffuse, diffuse, lighting || review);
const target = await snapshot(Number(copy), wood, surfaces, diffuse);
for (const [type, table] of source.ids) {
  for (const id of table.keys()) assert(!target.ids.get(type).has(id), 'Shared ' + type + ' ' + id);
}
if (!diffuse) {
  if (wood) assert.deepEqual(applyWoodFinishes(source.content), { 'Upright piano': 42, 'Coffee table': 103 });
  if (surfaces) assert.deepEqual(applySurfaces(source.content), { Metal: 33, Fabric: 27, Paint: 18, Floor: 3 });
}
if (values.calibrated) {
  const { auditCalibration } = await import('./calibrated-audit.mjs');
  auditCalibration(source, target);
}
assert.deepEqual(target.content, source.content);
if (review) {
  assert.deepEqual(target.panorama, source.panorama);
  const describe = s => ({ project: s.projectId, scene: s.sceneId, folder: s.rootFolder, root: s.rootNode,
    camera: s.defaultCamera, environment: s.environment, revision: s.environmentRevision });
  console.log(JSON.stringify({ source: describe(source), copy: describe(target), counts: target.counts,
    panorama: target.panorama, components: target.content.nodes.reduce((n, node) =>
      n + Object.keys(node.components).length, 0) }, null, 2));
} else if (lighting) {
  const { lightingAudit } = await import('./room-lighting-audit.mjs');
  console.log(JSON.stringify(await lightingAudit(source, target, benchmark, copyReport), null, 2));
} else if (benchmark) {
  const { room } = JSON.parse(await readFile(benchmark, 'utf8'));
  const file = surfaces ? './rendering-r1.6.2.json' : wood ? './rendering-r1.6.1.json' : './rendering-r1.4.json';
  const reference = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8')).room;
  assert.equal(room.projectId, Number(copy));
  assert.equal(room.sceneId, target.sceneId);
  // The raw API digest includes project-local IDs, which must differ.
  assert.match(room.inputSha256, /^[a-f0-9]{64}$/);
  if (wood) assert.equal(room.inputSha256, reference.inputSha256);
  else assert.notEqual(room.inputSha256, reference.inputSha256);
  const fields = [
    'images', 'cameras', 'width', 'height', 'placements', 'materials', 'batches', 'cold', 'warm', 'memory',
  ];
  for (const key of fields) {
    assert.deepEqual(room[key], reference[key], 'Changed ' + key);
  }
}
if (!lighting && !review) console.log('Matched independent Music Room projects', target.counts);
