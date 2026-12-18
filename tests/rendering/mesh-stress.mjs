/* global performance */
import Scene from '../../src/Scene/Types/Scene';
import { meshFields } from '../../src/Inspector/Fields/ComponentFields';
import { lathes } from './showcase/studio.mjs';
import { projectedWindingDraws } from './mesh-winding.mjs';
import { expectedMeshBatches } from './mesh-batches.mjs';
import { delayReplacement } from './mesh-editing.mjs';
import { check } from '../inspector/input.mjs';

// A hundred placements of Rack each inherit the same rounded Panel. Drive the
// inspector targets and the real save queue, measuring only mesh buffers.
export async function verifyMeshStress({ workshop, renderer, ready, draw, counts, checkBuffers, resetPeak }) {
  const start = { ...counts };
  const size = 100;
  const panels = scene => scene.root.children.map(rack => rack.children[0]);
  const batch = node => node.meshDrawable.drawable;
  const scene = await Scene.fromDescriptor(workshop);
  let editedId;
  const edits = 300;
  let bevel, width, burst;
  try {
    const nodes = panels(scene);
    check(nodes.length === size, 'Missing nested Mesh placements');
    const [front, sibling] = nodes;
    editedId = front.parent.actualNodeId;
    await ready(scene, nodes);
    scene.renderScene();
    const shared = batch(front);
    check(nodes.every(n => batch(n) === shared) && counts.builds === start.builds + 1, 'Cold Mesh sharing');
    checkBuffers(1, 1, 'Cold Mesh scene');
    const warm = { ...counts };
    const originalX = renderer.camera.position[0];
    for (let i = 0; i < 20; i++) {
      renderer.camera.position[0] = originalX + (i < 10 ? 0 : (i - 10) / 20);
      await draw(size);
    }
    renderer.camera.position[0] = originalX;
    for (let i = 0; i < 10; i++) {
      const custom = i % 2 === 0;
      front.meshRuntime.castShadows = !custom;
      front.meshRuntime.materialId = custom ? 1 : undefined;
      await ready(scene, [front]);
      check(batch(front).vertexBuffer === shared.vertexBuffer && front.meshDrawable.castShadows === !custom,
        'Mesh placement swap changed geometry or lost shadow flag');
      await draw(size, custom ? 2 : 1);
      checkBuffers(1, custom ? 2 : 1, 'Mesh placement swap');
    }
    check(counts.builds === warm.builds && counts.bytes === warm.bytes && counts.writes === warm.writes,
      'Static frames, navigation or placement edits regenerated geometry');

    const owner = front.sceneObject.components.Mesh;
    const begin = key => scene.beginPropertyEdit(front, meshFields[key].target(owner, front));
    const radius = begin('bevelRadius');
    check(radius.preview(0.5), 'Maximum radius rejected');
    await ready(scene, [front]);
    const clamped = batch(front);
    const built = counts.builds;
    for (let i = 1; i <= 100; i++) check(radius.preview(i), 'Clamped radius rejected');
    check(!front.meshLoading && batch(front) === clamped && counts.builds === built, 'Equivalent radii rebuilt');
    radius.cancel();
    await ready(scene, [front]);
    check(batch(front) === shared && !scene.canUndoScene, 'Cancelled edit retained a unique mesh');

    // Count actual drawable publications independently of the number of waits.
    // All requests in these sweeps change the effective geometry.
    async function sweep(edit, steps, interval, valueAt, render) {
      const runtime = front.meshRuntime;
      const bind = runtime.bindDrawable;
      const before = { ...counts };
      const peak = resetPeak();
      const publicationMs = [];
      const frameMs = [];
      let inputTime;
      let publications = 0;
      runtime.bindDrawable = function(target) {
        bind.call(this, target);
        if (target) {
          publications++;
          if (render) publicationMs.push(performance.now() - inputTime);
        }
      };
      const started = performance.now();
      try {
        for (let i = 1; i <= steps; i++) {
          const value = valueAt(i);
          const displayed = front.meshDrawable;
          if (render) inputTime = performance.now();
          check(edit.preview(value), 'Mesh preview rejected at ' + i);
          check(front.meshLoading && front.meshDrawable === displayed, 'Lost displayed mesh at ' + i);
          const held = i <= interval ? 1 : 2;
          checkBuffers(held, held, 'Queued preview ' + i);
          if (i % interval === 0) {
            await ready(scene, [front]);
            checkBuffers(2, 2, 'Published preview ' + i);
            check(publications === i / interval && batch(front) !== shared, 'Unexpected publication at ' + i);
            if (render) {
              // draw waits for GPU completion. This excludes display presentation.
              await draw(size, 2);
              frameMs.push(performance.now() - inputTime);
            } else check(Math.abs(front.meshWorldBounds.max[0] - value / 2) < 1e-6, 'Stale preview bounds');
          }
          check(batch(sibling) === shared, 'Sibling lost shared geometry');
        }
      } finally {
        delete runtime.bindDrawable;
      }
      const result = {
        steps, interval, publications, superseded: steps - publications,
        ms: performance.now() - started, draws: counts.draws - before.draws,
        builds: counts.builds - before.builds, geometryBuffers: counts.buffers - before.buffers,
        geometryBytes: counts.bytes - before.bytes, instanceBuffers: counts.instanceBuffers - before.instanceBuffers,
        instanceBytes: counts.allocatedInstanceBytes - before.allocatedInstanceBytes, peak,
      };
      if (render) {
        check(publicationMs.length === steps && frameMs.length === steps &&
          frameMs.every((ms, i) => ms >= publicationMs[i] && publicationMs[i] >= 0), 'Missing preview timings');
        result.preview = { publicationMs, frameMs };
      }
      const groups = steps / interval;
      const surfaces = groups === 1 ? 2 : 3;
      check(result.builds === groups && result.geometryBuffers === groups * 4 &&
        result.geometryBytes === groups * 8936 && counts.writes === before.writes &&
        result.instanceBuffers === groups * 3 && result.instanceBytes === groups * 160000,
        'Unexpected preview allocations ' + JSON.stringify(result));
      check(peak.geometryBytes === surfaces * 8936 && peak.instanceBytes === surfaces * 160000,
        'Unexpected preview peak ' + JSON.stringify(result));
      check(result.draws === (render ? steps * 2 : 0), 'Unexpected preview draws');
      return result;
    }

    // Revisit every radius on the return trip. Keep the original alive on 99 siblings.
    const gesture = begin('bevelRadius');
    bevel = await sweep(gesture, 63, 1, i => (50 + Math.min(i - 1, 63 - i)) / 1000, true);
    const published = counts.builds;
    gesture.commit();
    await scene.pendingSaves;
    check(!scene.saveErrors.size && scene.sceneUndo.length === 1, 'Bevel gesture split history');
    await scene.stepSceneHistory('undo');
    await ready(scene, nodes);
    check(!scene.saveErrors.size && !scene.canUndoScene && batch(front) === shared &&
      counts.builds === published, 'Bevel undo failed to reuse original');
    checkBuffers(1, 1, 'Undo bevel');

    const widthAt = i => 1 + i / edits;
    const single = begin('width');
    burst = await sweep(single, edits, edits, widthAt, false);
    const builtBeforeCancel = counts.builds;
    single.cancel();
    await ready(scene, [front]);
    check(!scene.canUndoScene && batch(front) === shared && counts.builds === builtBeforeCancel,
      'Burst cancellation failed to restore shared geometry');
    checkBuffers(1, 1, 'Cancel width burst');

    const edit = begin('width');
    width = await sweep(edit, edits, 5, widthAt, false);
    edit.commit();
    await scene.pendingSaves;
    check(!scene.saveErrors.size && scene.sceneUndo.length === 1, 'Continuous edit split history');
    const history = async direction => {
      await scene.stepSceneHistory(direction);
      await ready(scene, nodes);
      check(!scene.saveErrors.size, 'Nested history failed ' + direction);
    };
    const committed = counts.builds;
    await history('undo');
    check(batch(front) === shared && counts.builds === committed, 'Undo rebuilt shared original');
    checkBuffers(1, 1, 'Undo width');
    const changeOverride = async (direction, label) => delayReplacement(async () => {
      await scene.stepSceneHistory(direction);
      check(front.meshLoading && owner.geometry.width.override && batch(front) === shared &&
        batch(sibling) === shared, 'Missing pending width override');
      const target = scene.getApplyTargets(front, 'Mesh', 'geometry.width').find(item => item.label === label);
      check(target, 'Missing ' + label);
      target.action();
      await scene.pendingSaves;
    });
    const reverted = await changeOverride('redo', 'Revert Override');
    await ready(scene, nodes);
    check(!reverted.geometryLease && !owner.geometry.width.override && !scene.saveErrors.size &&
      nodes.every(n => batch(n) === shared && n.meshRuntime.geometry.width === 1), 'Pending revert failed');
    checkBuffers(1, 1, 'Pending revert');
    await changeOverride('undo', 'Apply as override in Rack');
    await ready(scene, nodes);
    check(!scene.saveErrors.size && nodes.every(n => batch(n) === batch(front)) && !owner.geometry.width.override,
      'Nested transfer did not converge on one geometry');
    checkBuffers(1, 1, 'Nested transfer');
    await history('undo');
    check(owner.geometry.width.override && sibling.meshRuntime.geometry.width === 1, 'Nested transfer undo');
    await history('redo');
    check(sibling.meshRuntime.geometry.width === 2, 'Nested transfer redo');
    await history('undo');
    await draw(size, 2);
  } finally {
    scene.dispose();
  }
  checkBuffers(0, 0, 'Close edited scene');

  const reloads = 20;
  let savedWidth = 2;
  for (let i = 0; i < reloads; i++) {
    const reopened = await Scene.fromDescriptor(workshop);
    try {
      const nodes = panels(reopened);
      await ready(reopened, nodes);
      reopened.renderScene();
      const edited = nodes.filter(n => n.parent.actualNodeId === editedId);
      check(edited.length === 1 && nodes.every(n => {
        const local = n === edited[0];
        return n.meshRuntime.geometry.width === (local ? savedWidth : 1) && n.meshRuntime.geometry.bevelRadius === 0.25
          && n.sceneObject.components.Mesh.geometry.width.override === (local && savedWidth !== 1);
      }), 'Nested Mesh placement changed on reopen');
      const expected = savedWidth === 1 ? 1 : 2;
      await draw(size, expected);
      checkBuffers(expected, expected, 'Reopen ' + i);
      // Alternate a field revert and a new local edit. The following load
      // must see the last committed descriptor, including pruned groups.
      const node = edited[0];
      if (i % 2 === 0) {
        reopened.getApplyTargets(node, 'Mesh', 'geometry.width')
          .find(item => item.label === 'Revert Override').action();
        savedWidth = 1;
      } else {
        const target = meshFields.width.target(node.sceneObject.components.Mesh, node);
        const edit = reopened.beginPropertyEdit(node, target);
        savedWidth = 2 + i;
        check(edit.preview(savedWidth), 'Reopened width edit rejected');
        edit.commit();
      }
      await reopened.pendingSaves;
      await ready(reopened, nodes);
      check(!reopened.saveErrors.size && reopened.sceneUndo.length === 1 &&
        node.meshRuntime.geometry.width === savedWidth, 'Reopened edit failed');
      const unique = savedWidth === 1 ? 1 : 2;
      checkBuffers(unique, unique, 'Resave ' + i);
      await draw(size, unique);
    } finally {
      reopened.dispose();
    }
    checkBuffers(0, 0, 'Close ' + i);
  }
  check(counts.writes === start.writes, 'Rewrote immutable geometry');
  return { size, bevel, width, burst, reloads,
    builds: counts.builds - start.builds, bytes: counts.bytes - start.bytes };
}

// Twenty placements each contain the same five nested prefab assets.
export async function verifyRotationStress({ gallery, shapes, ready, draw, counts, checkBuffers }) {
  const batches = shapes.length;
  const size = 20 * batches;
  const frames = 20;
  let editedId;
  let bytes;
  let frameMs;
  for (let load = 0; load < 2; load++) {
    const before = { ...counts };
    const scene = await Scene.fromDescriptor(gallery);
    try {
      const groups = scene.root.children;
      const nodes = groups.flatMap(group => group.children);
      check(groups.length === 20 && nodes.length === size, 'Missing nested rotational meshes');
      await ready(scene, nodes);
      scene.renderScene();
      for (const [row, group] of groups.entries()) {
        const local = load === 1 && group.actualNodeId === editedId;
        group.transformRuntime.setPosition((row % 5 - 2) * 10, 0, -Math.floor(row / 5) * 3);
        group.transformRuntime.setScale(1.25, 1, 0.8);
        check(group.children.length === batches, 'Incomplete prefab');
        for (const [i, node] of group.children.entries()) {
          node.transformRuntime.setPosition((i - 2) * 2, 0.8, 0);
          const geometry = node.meshRuntime.geometry;
          check(Object.entries(shapes[i]).every(([key, value]) => geometry[key] === value)
            && geometry.radialSegments === (local ? 48 : 32)
            && node.sceneObject.components.Mesh.geometry.radialSegments.override === local,
          'Saved geometry mismatch at ' + [row, i]);
        }
      }
      const expected = load ? 2 * batches : batches;
      check(counts.builds - before.builds === expected && counts.buffers - before.buffers === 4 * expected,
        'Unexpected geometry work on load ' + load);
      if (load) {
        check(groups.some(group => group.actualNodeId === editedId), 'Missing edited placement');
        await draw(size, 2 * batches);
        checkBuffers(2 * batches, 2 * batches, 'Reopened rotational meshes');
        break;
      }
      bytes = counts.bytes - before.bytes;
      check(bytes === 81544, 'Unexpected rotational geometry upload ' + bytes);
      checkBuffers(batches, batches, 'Cold rotational meshes');
      await draw(size, batches);
      const warm = { ...counts };
      const then = performance.now();
      for (let i = 0; i < frames; i++) await draw(size, batches);
      frameMs = (performance.now() - then) / frames;
      // Two regular runs surrounding a reflected run share one regular draw.
      for (const group of groups.slice(5, 15)) group.transformRuntime.setScale(-1.25, 1, 0.8);
      await draw(size, 2 * batches);
      check(projectedWindingDraws(expectedMeshBatches(nodes.map(n => n.meshDrawable))) === 2 * batches,
        'Expected two winding groups per rotational shape');
      for (const group of groups) group.transformRuntime.setScale(-1.25, 1, 0.8);
      await draw(size, batches);
      check(counts.builds === warm.builds && counts.buffers === warm.buffers && counts.bytes === warm.bytes
        && counts.writes === warm.writes, 'Static frames or reflections regenerated geometry');
      const first = groups[0];
      editedId = first.actualNodeId;
      for (const node of first.children) {
        const target = meshFields.radialSegments.target(node.sceneObject.components.Mesh, node);
        scene.setComponentProperty(node, target, 48);
        await scene.pendingSaves;
      }
      await ready(scene, nodes);
      check(!scene.saveErrors.size && counts.builds === warm.builds + batches, 'Unexpected rotational edit work');
      checkBuffers(2 * batches, 2 * batches, 'Edited rotational meshes');
      await draw(size, 2 * batches);
    } finally {
      scene.dispose();
      checkBuffers(0, 0, 'Rotational mesh disposal');
    }
  }
  return { size, batches, bytes, frames, frameMs };
}

// Exercise the same detailed profiles as the visual sheet through the saved Mesh path.
export async function verifyLatheStress({ latheStage, ready, draw, counts, checkBuffers }) {
  const frames = 20;
  const [, leg] = lathes[0], [, vase] = lathes[1];
  const modified = leg.profile.map((point, i) => i === 1 ? { ...point, radius: 0.175 } : point);
  let editedId, frameMs;
  const bytes = 118768 + 75544;
  const batch = node => node.meshDrawable.drawable;
  for (let load = 0; load < 2; load++) {
    const before = { ...counts };
    const scene = await Scene.fromDescriptor(latheStage);
    try {
      const nodes = scene.root.children;
      await ready(scene, nodes);
      scene.renderScene();
      const legs = nodes.filter(node => node.meshRuntime.geometry.capTop);
      check(nodes.length === 5 && legs.length === 4, 'Missing studio legs or vase');
      for (const [i, node] of nodes.entries()) {
        const geometry = node.meshRuntime.geometry;
        const local = node.actualNodeId === editedId;
        const source = geometry.capTop ? leg : vase;
        const profile = local ? modified : source.profile;
        check(geometry.type === 'lathe' && geometry.capBottom && geometry.radialSegments === source.radialSegments
          && geometry.profile.length === profile.length && profile.every(({ radius, height, sharp }, j) => {
            const p = geometry.profile[j];
            return p.radius === radius && p.height === height && p.sharp === sharp;
          }) && node.sceneObject.components.Mesh.geometry.profile.override === local, 'Saved Lathe mismatch ' + i);
        node.transformRuntime.setPosition((i - 2) * 1.25, 0.8, 0);
        node.transformRuntime.setScale(1.25, 1, 0.8);
      }
      const expected = 2 + load;
      check(counts.builds - before.builds === expected && counts.buffers - before.buffers === 4 * expected
        && counts.bytes - before.bytes === bytes + load * 118768, 'Unexpected Lathe upload on load ' + load);
      checkBuffers(expected, expected, 'Saved studio lathes');
      await draw(5, expected);
      const warm = { ...counts };
      const first = load ? legs.find(node => node.actualNodeId === editedId) : legs[0];
      const shared = batch(legs.find(node => node !== first));
      if (!load) {
        check(legs.every(node => batch(node) === shared), 'Detailed legs did not share geometry');
        const start = performance.now();
        for (let i = 0; i < frames; i++) await draw(5, 2);
        frameMs = (performance.now() - start) / frames;
        // Regular legs share one draw and the reflected pair shares another.
        for (const node of legs.slice(1, 3)) node.transformRuntime.setScale(-1.25, 1, 0.8);
        await draw(5, 3);
        check(projectedWindingDraws(expectedMeshBatches(nodes.map(n => n.meshDrawable))) === 3,
          'Expected two leg draws and one vase draw');
        for (const node of nodes) node.transformRuntime.setScale(-1.25, 1, 0.8);
        await draw(5, 2);
        for (const node of nodes) node.transformRuntime.setScale(1.25, 1, 0.8);
        check(counts.builds === warm.builds && counts.buffers === warm.buffers && counts.bytes === warm.bytes
          && counts.writes === warm.writes, 'Warm Lathe frames or reflection rewrote geometry');
        editedId = first.actualNodeId;
        const target = meshFields.profile.target(first.sceneObject.components.Mesh, first);
        scene.setComponentProperty(first, target, modified);
        await scene.pendingSaves;
        await ready(scene, nodes);
        check(!scene.saveErrors.size && counts.builds === warm.builds + 1 && counts.bytes === warm.bytes + 118768,
          'Lathe edit did not upload exactly one replacement');
        await draw(5, 3);
        checkBuffers(3, 3, 'Edited studio leg');
      }
      check(first && batch(first) !== shared && legs.every(node => node === first || batch(node) === shared),
        'Studio leg override leaked');
      if (load) {
        scene.getApplyTargets(first, 'Mesh', 'geometry.profile')
          .find(item => item.label === 'Revert Override').action();
        await scene.pendingSaves;
        await ready(scene, nodes);
        check(!scene.saveErrors.size && batch(first) === shared && counts.builds === warm.builds,
          'Profile Revert did not rejoin the shared mesh');
        await draw(5, 2);
        checkBuffers(2, 2, 'Reverted studio leg');
      }
      check(counts.writes === before.writes, 'Rewrote immutable Lathe geometry');
    } finally {
      scene.dispose();
      checkBuffers(0, 0, 'Studio Lathe disposal');
    }
  }
  return { bytes, frames, frameMs };
}
