/* global performance */
import Http from '../../src/Http/src';
import { meshFields } from '../../src/Inspector/Fields/ComponentFields';
import { check } from '../inspector/input.mjs';
import { trackGeometry } from '../rendering/geometry-probe.mjs';
import { waitForMeshes } from './room-fixture.mjs';

// Use the scene's normal property, propagation and history paths. A private
// property store replaces the server for this disposable editing exercise.
export async function editTable({ device, study, draw }, table, top, bounds) {
  const { scene } = study;
  const patch = Http.patch;
  const name = n => n.sceneObject.name.get();
  const body = top.find(n => name(n) === 'Inlaid top');
  const sweep = body.meshRuntime.geometry.type === 'sweep';
  const store = new Map();
  for (const n of top) {
    for (const type of ['Mesh', 'Transform']) {
      const id = n.sceneObject.id;
      store.set('/api/scene-objects/' + id + '/components/' + type + '/property',
        JSON.parse(JSON.stringify(scene.objects.get(id).components.get(type))));
    }
  }
  const initial = JSON.stringify([...store]);
  const before = await draw(true);
  const tracker = trackGeometry(device, undefined, { meshInstancesOnly: true });
  const peak = tracker.resetPeak();
  const history = scene.sceneUndo.length;
  const section = JSON.stringify(body.meshRuntime.geometry.section);
  Http.patch = async (url, { path, value }) => {
    const props = store.get(url);
    check(props && value, 'Unexpected study edit ' + url);
    const target = path.slice(0, -1).reduce((data, key) => data[key], props);
    target[path.at(-1)] = JSON.parse(JSON.stringify(value.value));
    return { ok: true, body: () => JSON.parse(JSON.stringify(props)) };
  };
  async function ready() {
    await scene.pendingSaves;
    await waitForMeshes(top, performance.now());
    check(!scene.saveErrors.size && !scene.meshErrors.size, 'Table edit failed');
    study.scene.root.renderNode.updateTransforms();
    check(JSON.stringify(body.meshRuntime.geometry.section) === section, 'Edge section changed');
  }
  async function change(node, key, value, cancel = false) {
    const owner = node.sceneObject.components.Mesh;
    const edit = scene.beginPropertyEdit(node, meshFields[key].target(owner, node));
    check(edit.preview(value), 'Invalid ' + key + ' preview');
    if (cancel) {
      await ready();
      edit.cancel();
    } else check(edit.commit(), 'Invalid ' + key + ' commit');
    await ready();
  }
  const start = performance.now();
  try {
    if (sweep) await change(body, 'width', 0.762);
    else {
      const extra = 0.0508 / table.transformRuntime.scale[0];
      for (const n of top) {
        const part = name(n);
        if (part === 'Marquetry panel') continue;
        const { scale, position } = n.transformRuntime;
        if (n.meshRuntime.geometry.type === 'box') {
          await change(n, 'width', n.meshRuntime.geometry.width + extra / scale[0]);
        } else {
          const transform = part === 'Polished end lip'
            ? { scale: [scale[0], scale[1] + extra, scale[2]] }
            : { translate: [position[0] + Math.sign(position[0]) * extra / 2, position[1], position[2]] };
          check(await scene.commitTransform(n, transform), 'Rim realignment failed');
          await ready();
        }
      }
    }
    const widthMs = +(performance.now() - start).toFixed(2);
    const result = bounds(table, top);
    check(Math.abs(result.max[0] - result.min[0] - 0.762) < 0.001, 'Incorrect edited width');
    const widthEdits = scene.sceneUndo.length - history;
    check(widthEdits === (sweep ? 1 : 15), 'Unexpected width commands');
    const widened = await draw(true);
    const widenedStore = JSON.stringify([...store]);
    let scallopMs;
    if (sweep) {
      const outline = JSON.parse(JSON.stringify(body.meshRuntime.geometry.outline));
      outline[0].outgoing.x = -0.06 / 0.762;
      await change(body, 'outline', outline, true);
      check(await draw(true) === widened && JSON.stringify([...store]) === widenedStore, 'Cancel changed width');
      const begin = performance.now();
      await change(body, 'outline', outline);
      scallopMs = +(performance.now() - begin).toFixed(2);
      check(scene.sceneUndo.length === history + 2 && await draw(true) !== widened, 'Scallop did not change');
    }
    const replay = async (direction, count) => {
      for (let i = 0; i < count; i++) await scene.stepSceneHistory(direction);
      await ready();
    };
    const commands = widthEdits + Number(sweep);
    const edited = await draw(true);
    await replay('undo', commands);
    check(await draw(true) === before && JSON.stringify([...store]) === initial, 'Undo did not restore the top');
    await replay('redo', commands);
    check(await draw(true) === edited, 'Redo did not restore the edit');
    await replay('undo', commands);
    check(await draw(true) === before && JSON.stringify([...store]) === initial, 'Study restoration failed');
    const { builds, bytes } = tracker.counts;
    return { widthEdits, widthMs, scallopMs, builds, bytes, peak };
  } finally {
    Http.patch = patch;
    tracker.restore();
  }
}
