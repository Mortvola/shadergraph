import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { mat4, quat } from 'wgpu-matrix';

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const xyz = values => Array.from(values, value => +value.toFixed(5));

function inventory({ nodes, assets, root }) {
  const lights = [];
  const finishes = new Map();
  let casters = 0;
  const visited = new Set();
  function visit(index, parent, path) {
    assert(!visited.has(index), 'Repeated node');
    visited.add(index);
    const { components, children, name } = nodes[index];
    const { Transform: transform, Light: light, Mesh, Cube } = components;
    assert.notEqual(transform.enabled, false);
    const { translate, rotate, scale } = transform;
    const world = mat4.translate(parent, translate);
    mat4.multiply(world, mat4.fromQuat(quat.fromEuler(...rotate, 'xyz')), world);
    mat4.scale(world, scale, world);
    if (light) {
      const ray = world.slice(8, 11);
      lights.push({ name, parent: path.join('/'), position: xyz(world.slice(12, 15)),
        ...(light.lightType !== 'point' && { ray: xyz(ray.map(v => -v / Math.hypot(...ray))) }),
        ...light });
    }
    const surface = Mesh ?? Cube;
    if (surface) {
      if (surface.castShadows !== false) casters++;
      const { name, shader, properties } = assets[surface.materialId];
      const item = finishes.get(surface.materialId) ?? { name, shader: assets[shader].name, placements: 0,
        ...Object.fromEntries(properties.map(p => [p.name, p.value.value])) };
      item.placements++;
      finishes.set(surface.materialId, item);
    }
    for (const child of children) visit(child, world, [...path, name]);
  }
  visit(root, mat4.identity(), []);
  assert.equal(visited.size, nodes.length);
  assert.equal(lights.length, 19);
  const unusedMaterials = Object.entries(assets).filter(([key, a]) => a.shader && !finishes.has(key))
    .map(([key]) => key);
  return { lights, casters, finishes: [...finishes.values()], unusedMaterials };
}

export async function lightingAudit(source, target, originalPath, copyPath) {
  assert.deepEqual(source.panorama, target.panorama);
  const settings = room => ({ ...room.environment, assetId: room.panorama.key });
  assert.deepEqual(settings(source), settings(target));
  const [archive] = await json(new URL('./rendering-r2.6.7.json', import.meta.url));
  const baseline = (await json(new URL('./rendering-r2.5.5-room.json', import.meta.url))).trials[0];
  async function verify(room, file) {
    const report = await json(file);
    assert.equal(report.project, room.projectId);
    assert.equal(report.scene, room.sceneId);
    assert.deepEqual(report.trials.map(t => t.reverse), [false, true]);
    for (const trial of report.trials) {
      assert.equal(trial.inputSha256, report.trials[0].inputSha256);
      assert.equal(trial.hdrSha256, baseline.hdrSha256);
      assert.deepEqual(trial.settings, { ...baseline.settings, assetId: room.environment.assetId });
      assert.deepEqual(trial.cameras, baseline.cameras);
      assert.deepEqual([trial.width, trial.height], [1400, 1050]);
      for (let i = 1; i <= 3; i++) {
        assert.equal(trial.images['on-' + i], archive.images['global-' + i]);
        assert.equal(trial.images['off-' + i], baseline.images['off-' + i]);
      }
    }
    return { project: report.project, scene: room.sceneId, rootFolder: room.rootFolder,
      rootNode: room.rootNode, defaultCamera: room.defaultCamera, environmentRevision: room.environmentRevision,
      images: report.trials[0].images, browser: report.trials[0].product, adapter: report.trials[0].adapter,
      environmentId: room.environment.assetId, inputSha256: report.trials[0].inputSha256 };
  }
  const original = await verify(source, originalPath);
  const copy = await verify(target, copyPath);
  assert.equal(original.inputSha256, archive.inputSha256);
  assert.notEqual(original.inputSha256, copy.inputSha256);
  return { original, copy, counts: target.counts, environment: settings(target), panorama: target.panorama,
    pointShadowSlots: target.content.pointShadowSlots, ...inventory(target.content) };
}
