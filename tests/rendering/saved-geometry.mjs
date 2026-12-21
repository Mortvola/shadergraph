/* global window, document, performance, setTimeout */
import section from './table-section.json';
import tabletop from './table-outline.json';
import { meshFields } from '../../src/Inspector/Fields/ComponentFields';
import { gpu } from '../../src/Renderer/Gpu';
import Renderer from '../../src/Renderer/Renderer';
import Scene from '../../src/Scene/Types/Scene';
import Project from '../../src/Project/Types/Project';
import { store } from '../../src/State/store';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';
import { check } from '../inspector/input.mjs';
import { verifySweepStudy } from './sweep-study.mjs';
import { verifyLatheStress, verifyMeshStress, verifyRotationStress } from './mesh-stress.mjs';
import { delayReplacement, verifyEditingView } from './mesh-editing.mjs';
import { measureRetention } from './geometry-retention.mjs';
import { installTintMaterial } from './tint-material.mjs';
import { verifyMeshSwitching } from './mesh-switching.mjs';
import { measureLifecycle } from './mesh-lifecycle.mjs';
import { verifyMeshRemoval } from './mesh-removal.mjs';
import { trackGeometry } from './geometry-probe.mjs';

async function ready(scene, nodes) {
  const deadline = performance.now() + 10000;
  check(scene.root && nodes.length, scene.treeError || 'Missing saved hierarchy');
  while (nodes.some(n => !n.meshDrawable || n.meshLoading)) {
    check(!scene.treeError && performance.now() < deadline, scene.treeError || 'Mesh binding timed out');
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

// Runs against the isolated PostgreSQL fixture before the saved inspector edits.
window.verifySavedGeometry = async ({
  projectId, world, stage, sweepStage, lifetimes, meshStage, workshop, overflowStage, gallery, shapes,
  table, latheStage,
}) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  device.pushErrorScope('validation');
  // Initialize shadow passes, then exclude the floor from mesh counts and picks.
  let renderer = await Renderer.create();
  renderer.scene.removeNode(renderer.floor);
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  renderer.camera.rotateX = 0;
  renderer.camera.position[1] = 1;
  renderer.setCanvas(canvas);
  const pixels = document.createElement('canvas');
  pixels.width = canvas.width;
  pixels.height = canvas.height;
  const context = pixels.getContext('2d', { willReadFrequently: true });
  const project = new Project();
  await project.open(projectId);
  store.mainView = renderer;
  store.project = project;
  shaderManager.shaders.set(1, { id: 1, descriptor: litDescriptor });
  materialManager.materialItems.set(1, new MaterialItem(materialManager,
    { id: 1, name: 'Fixture', shaderId: 1, properties: [] }));

  const { counts, live, instances, restore, checkBuffers, resetPeak, ownership } =
    trackGeometry(device, undefined, { meshInstancesOnly: true });
  async function draw(expected, batches = 1, sample = false) {
    const before = { ...counts };
    renderer.scene.updateTransforms();
    await renderer.drawScene(performance.now());
    if (sample) context.drawImage(canvas, 0, 0);
    await device.queue.onSubmittedWorkDone();
    check(counts.draws - before.draws === batches && counts.instances - before.instances === expected,
      'Unexpected saved draw ' + JSON.stringify({ before, counts }));
    if (sample) return context.getImageData(0, 0, canvas.width, canvas.height).data;
  }
  const cycles = 100;
  try {
    for (let i = 0; i < cycles; i++) {
      const scene = await Scene.fromDescriptor(world);
      try {
        const boxes = scene.root.children.map(rig => rig.children.find(n => n.cubeRuntime));
        check(boxes.length === 2 && boxes.every(Boolean), 'Missing nested prefab placements');
        await ready(scene, boxes);
        scene.renderScene();
        await draw(2);
        checkBuffers(1, 1, 'Reload ' + i);
      } finally {
        scene.dispose();
      }
      checkBuffers(0, 0, 'Dispose ' + i);
    }
    const reloads = { ...counts };
    check(reloads.builds === cycles && reloads.buffers === cycles * 4 && reloads.bytes === cycles * 1032 &&
      reloads.writes === 0, 'Unexpected reload work ' + JSON.stringify(reloads));

    const items = project.getAllItemsOfType('scene');
    const active = items.find(item => item.itemId === stage.id);
    const cached = items.find(item => item.itemId === world.id);
    const scene = await active.getItem();
    const [first, second] = scene.root.children;
    await ready(scene, [first, second]);
    const shared = first.cubeDrawable.drawable;
    check(first.id === second.id && first.actualNodeId !== second.actualNodeId &&
      first.cubeRuntime !== second.cubeRuntime && second.cubeDrawable.drawable === shared, 'Prefab isolation');
    scene.renderScene();
    const background = await draw(2, 1, true);
    first.transformRuntime.setPosition(0, 1, 0);
    const image = await draw(2, 1, true);
    const center = 4 * (100 * canvas.width + 160);
    check(image.slice(center, center + 3).some((v, i) => v !== background[center + i]), 'Missing visible cube');
    const pick = () => scene.root.renderNode.modelHitTest([0, 1, 4, 1], [0, 0, -1, 0]);
    check(pick()?.node === first.renderNode && second.renderNode.translate[0] === 3, 'Picking or transform isolation');
    renderer.setOutlineMesh(first.renderNode);
    const outlined = await draw(2, 1, true);
    renderer.setOutlineMesh(null);
    check(outlined.some((value, i) => value !== image[i]), 'Missing selection outline');
    first.cubeRuntime.castShadows = false;
    for (let i = 0; i < 10; i++) {
      const custom = i % 2 === 0;
      first.cubeRuntime.materialId = custom ? 1 : undefined;
      await ready(scene, [first]);
      const batch = first.cubeDrawable.drawable;
      check(batch.vertexBuffer === shared.vertexBuffer && (batch !== shared) === custom &&
        !first.cubeDrawable.castShadows && second.cubeDrawable.castShadows, 'Material or shadow isolation');
      await draw(2, custom ? 2 : 1);
      checkBuffers(1, custom ? 2 : 1, 'Material swap');
    }

    // Keep the sibling outside the frustum for the before/after pixel comparison.
    second.transformRuntime.setPosition(100, 1, 0);
    const beforeDelete = await draw(2, 1, true);
    const id = second.actualNodeId;
    await scene.deleteNode(second);
    check(!second.cubeDrawable && pick()?.node === first.renderNode, 'Deletion affected survivor');
    const survivor = await draw(1, 1, true);
    check(survivor.every((value, i) => beforeDelete[i] === value),
      'Visible survivor changed after deleting offscreen sibling');
    for (const direction of ['undo', 'redo', 'undo']) {
      await scene.stepSceneHistory(direction);
      const restored = scene.root.children.find(n => n.actualNodeId === id);
      check(!scene.saveErrors.size && !!restored === (direction === 'undo'), 'Prefab history ' + direction);
      if (restored) {
        await ready(scene, [restored]);
        check(restored.cubeDrawable.drawable === shared, 'Undo did not reuse surviving geometry');
      }
      await draw(restored ? 2 : 1);
    }

    scene.removeScene();
    const bindings = scene.root.children.map(node => node.binding);
    const detached = ownership('Detached cached scene', bindings);
    check(detached.displayed === 2 && detached.shared === 1, 'Scene detachment released active leases');
    const other = await cached.getItem();
    const boxes = other.root.children.map(rig => rig.children.find(n => n.cubeRuntime));
    await ready(other, boxes);
    bindings.push(...boxes.map(node => node.binding));
    other.renderScene();
    await draw(2);
    other.removeScene();
    check(await active.getItem() === scene && first.cubeDrawable.drawable === shared, 'Cached scene rebuilt');
    scene.renderScene();
    await draw(2);
    const retained = ownership('Cached scenes', bindings);
    check(retained.displayed === 4 && retained.shared === 1 && retained.geometries === 1 &&
      !retained.preparing && !retained.pending, 'Cached placement ownership changed');
    check(counts.builds === cycles + 1 && counts.buffers === 4 * (cycles + 1) && !counts.writes,
      'Rebuilt or rewrote geometry during editing or switching');
    project.releaseScenes(scene);
    const closed = ownership('Project close', bindings);
    check(Object.values(closed).every(value => value === 0), 'Project retained mesh resources');
    bindings.length = 0;
    const { exposed } = installTintMaterial();
    function wood(id, name, rgb) {
      const properties = [{ name: 'Tint', propertyId: 'tint', builtin: false,
        value: { dataType: 'color', value: [...rgb, 1] } }];
      const item = new MaterialItem(materialManager, { id, name, shaderId: 2, properties });
      item.syncShader(exposed);
      materialManager.materialItems.set(id, item);
    }
    wood(21, 'Maple', [0.9, 0.58, 0.24]);
    wood(22, 'Walnut', [0.18, 0.06, 0.025]);
    const panels = await Scene.fromDescriptor(meshStage);
    const shadows = renderer.directionalShadows;
    const render = shadows.render;
    let caster;
    shadows.render = function(encoder, casters, ...args) {
      caster = [...casters.keys()][0];
      return render.call(this, encoder, casters, ...args);
    };
    try {
      const [front, back] = panels.root.children;
      await ready(panels, [front, back]);
      panels.renderScene();
      back.transformRuntime.setPosition(0, 1, -2);
      back.meshRuntime.castShadows = false;
      check(front.meshRuntime !== back.meshRuntime && front.meshDrawable.drawable === back.meshDrawable.drawable,
        'Saved Mesh prefab failed to share geometry independently');
      const pick = x => panels.root.renderNode.modelHitTest([x, 1 + x, 4, 1], [0, 0, -1, 0])?.node;
      await draw(2);
      check(caster === front.meshDrawable.drawable && pick(0) === front.renderNode, 'Missing rounded caster or hit');
      await verifyEditingView({
        panels, front, back, renderer, draw, ready, counts, caster: () => caster, checkBuffers,
      });
      const props = back.sceneObject.components.Mesh;
      props.applyModifications({ geometry: { bevelRadius: 0 } }, true);
      await ready(panels, [back]);
      checkBuffers(2, 2, 'Flat and rounded prefabs');
      const image = await draw(2, 2, true);
      check(pick(0.48) === back.renderNode && front.meshRuntime.geometry.bevelRadius === 0.25,
        'Cut-away corner blocked picking or affected sibling');
      renderer.setOutlineMesh(front.renderNode);
      const rounded = await draw(2, 2, true);
      check(rounded.some((v, i) => v !== image[i]), 'Missing rounded outline');
      const previous = front.meshDrawable;
      front.sceneObject.components.Mesh.applyModifications({ geometry: { bevelSegments: 1 } }, true);
      check(front.meshDrawable === previous && front.meshLoading, 'Removed visible mesh during replacement');
      await ready(panels, [front]);
      const chamfer = await draw(2, 2, true);
      check(caster === front.meshDrawable.drawable && caster !== previous.drawable &&
        chamfer.some((v, i) => v !== rounded[i]), 'Outline or shadow mesh stayed stale after chamfer');
      front.meshRuntime.castShadows = false;
      await draw(2, 2);
      check(!caster, 'Disabled Mesh shadow still submitted');
      panels.root.resetRuntime();
      await draw(2, 2);
      check(caster === front.meshDrawable.drawable, 'Runtime reset lost Mesh shadows');
      const current = front.meshDrawable;
      const cylinder = { geometry: { type: 'cylinder', radius: 0.5, height: 1 } };
      front.sceneObject.components.Mesh.applyModifications(cylinder, true);
      check(front.meshDrawable === current && front.meshLoading, 'Box disappeared during shape switch');
      await ready(panels, [front]);
      back.meshRuntime.castShadows = false;
      panels.root.transformRuntime.setScale(-2, 1, 0.5);
      const outlined = await draw(2, 2, true);
      const batch = front.meshDrawable.drawable;
      check(caster === batch && batch !== current.drawable && batch.mesh.vertexCount === 132
        && pick(0) === front.renderNode && front.meshWorldBounds.max[0] === 1, 'Mirrored cylinder binding');
      renderer.setOutlineMesh(null);
      const plain = await draw(2, 2, true);
      check(plain.some((v, i) => v !== outlined[i]), 'Missing cylinder outline');
      props.applyModifications(cylinder, true);
      await ready(panels, [back]);
      check(back.meshDrawable.drawable === batch, 'Cylinders did not share geometry');
      checkBuffers(1, 1, 'Box to cylinder');
      const builds = counts.builds;
      await draw(2);
      await draw(2);
      check(counts.builds === builds, 'Cylinder regenerated during steady frames');
      props.applyModifications({ geometry: { capBottom: false } }, true);
      await ready(panels, [back]);
      check(back.meshDrawable.drawable.mesh.indexCount === 288, 'Open cylinder used closed geometry');
      checkBuffers(2, 2, 'Cylinder cap change');
      const cone = { geometry: { type: 'cone' } };
      front.sceneObject.components.Mesh.applyModifications(cone, true);
      props.applyModifications(cone, true);
      await ready(panels, [front, back]);
      const pointed = front.meshDrawable.drawable;
      checkBuffers(1, 1, 'Cylinder to cone');
      const imageCone = await draw(2, 1, true);
      check(caster === pointed && pointed.mesh.vertexCount === 98 && pointed.mesh.indexCount === 192
        && pick(0) === front.renderNode && front.meshWorldBounds.max[0] === 1, 'Mirrored cone binding');
      renderer.setOutlineMesh(front.renderNode);
      const outlineCone = await draw(2, 1, true);
      check(outlineCone.some((v, i) => v !== imageCone[i]), 'Missing cone outline');
      const priorBuilds = counts.builds;
      props.applyModifications({ geometry: { capTop: false } }, true);
      await draw(2);
      check(counts.builds === priorBuilds && back.meshDrawable.drawable === pointed, 'Tip cap rebuilt geometry');
      props.applyModifications({ geometry: { topRadius: 0.25, capBottom: false } }, true);
      await ready(panels, [back]);
      check(back.meshDrawable.drawable.mesh.vertexCount === 66, 'Open frustum gained a disk');
      checkBuffers(2, 2, 'Cone to open frustum');
      const sphere = { geometry: { type: 'sphere' } };
      front.sceneObject.components.Mesh.applyModifications(sphere, true);
      props.applyModifications(sphere, true);
      await ready(panels, [front, back]);
      const ball = front.meshDrawable.drawable;
      const selectedSphere = await draw(2, 1, true);
      check(caster === ball && ball === back.meshDrawable.drawable && ball.mesh.vertexCount === 559
        && ball.mesh.indexCount === 2880 && pick(0) === front.renderNode && front.meshWorldBounds.max[0] === 1,
      'Mirrored sphere binding');
      checkBuffers(1, 1, 'Shared spheres');
      renderer.setOutlineMesh(null);
      const sphereBuilds = counts.builds;
      const unselectedSphere = await draw(2, 1, true);
      check(unselectedSphere.some((v, i) => v !== selectedSphere[i]) && counts.builds === sphereBuilds,
        'Sphere outline or steady geometry');
      props.applyModifications({ geometry: { verticalSegments: 9 } }, true);
      await ready(panels, [back]);
      check(back.meshDrawable.drawable.mesh.indexCount === 1536, 'Vertical detail missing from sphere key');
      checkBuffers(2, 2, 'Sphere detail change');
      const capsule = { geometry: { type: 'capsule' } };
      front.sceneObject.components.Mesh.applyModifications(capsule, true);
      props.applyModifications(capsule, true);
      await ready(panels, [front, back]);
      const bolster = front.meshDrawable.drawable;
      renderer.setOutlineMesh(front.renderNode);
      const selectedCapsule = await draw(2, 1, true);
      check(caster === bolster && bolster === back.meshDrawable.drawable && bolster.mesh.vertexCount === 592
        && pick(0) === front.renderNode && front.meshWorldBounds.max[0] === 1, 'Mirrored capsule binding');
      checkBuffers(1, 1, 'Shared capsules');
      renderer.setOutlineMesh(null);
      const unselectedCapsule = await draw(2, 1, true);
      check(unselectedCapsule.some((v, i) => v !== selectedCapsule[i]), 'Missing capsule outline');
      props.applyModifications({ geometry: { height: 0.75 } }, true);
      await ready(panels, [back]);
      checkBuffers(2, 2, 'Capsule height change');
      const collapsed = back.meshDrawable.drawable;
      const collapseBuilds = counts.builds;
      props.applyModifications({ geometry: { height: 0.5 } }, true);
      await ready(panels, [back]);
      check(collapsed.mesh.indexCount === 2880 && collapsed === back.meshDrawable.drawable
        && counts.builds === collapseBuilds, 'Equivalent capsule heights rebuilt geometry');

      const top = { geometry: { type: 'extrusion', ...tabletop, height: 0.04072, bevelRadius: 0.005 } };
      front.sceneObject.components.Mesh.applyModifications(top, true);
      props.applyModifications(top, true);
      await ready(panels, [front, back]);
      const tableBatch = front.meshDrawable.drawable;
      const beforeDraw = counts.builds;
      await draw(2, 1);
      check(caster === tableBatch && back.meshDrawable.drawable === tableBatch && counts.builds === beforeDraw
        && Math.abs(front.meshWorldBounds.max[0] - 0.7112) < 1e-6, 'Mirrored extrusion bounds, shadow or cache');
      const above = x => panels.root.renderNode.modelHitTest([x, 3, 0, 1], [0, -1, 0, 0])?.node;
      check(above(0) === front.renderNode && above(-0.7) !== front.renderNode, 'Mirrored scallop picking');
      checkBuffers(1, 1, 'Shared extrusions');
      const sweep = { geometry: { type: 'sweep', ...tabletop, section, height: 0.04072, trimRepeats: 96 } };
      const frontProps = front.sceneObject.components.Mesh;
      frontProps.applyModifications(sweep, true);
      props.applyModifications(sweep, true);
      await ready(panels, [front, back]);
      const sharedRim = front.meshDrawable.drawable;
      await draw(2, 1);
      check(caster === sharedRim && sharedRim === back.meshDrawable.drawable && above(-0.7) !== front.renderNode,
        'Mirrored sweep shadow, sharing or cutaway');
      const outline = tabletop.outline.map((p, i) => i < 2 ? { x: p.x, z: p.z } : p);
      frontProps.applyModifications({ geometry: { outline } }, true);
      await ready(panels, [front]);
      await draw(2, 2);
      check(caster !== sharedRim && caster === front.meshDrawable.drawable && above(-0.7) === front.renderNode
        && back.meshDrawable.drawable === sharedRim, 'Straightening the scallop did not update the whole sweep');
      frontProps.applyModifications({ geometry: { outline: tabletop.outline } }, true);
      await ready(panels, [front]);
      check(front.meshDrawable.drawable === sharedRim, 'Sweep failed to rejoin shared geometry');
      checkBuffers(1, 1, 'Shared sweeps');
      frontProps.applyModifications({ materialId: 21 }, true);
      await ready(panels, [front]);
      const maple = await draw(2, 2, true);
      const capMaterial = front.meshDrawable.authoredMaterial;
      frontProps.applyModifications({ edgeMaterialId: 22 }, true);
      await ready(panels, [front]);
      const walnut = await draw(3, 3, true);
      check(walnut.some((value, i) => value < maple[i]), 'Darker edge finish did not change pixels');
      const edge = front.probeSurface.edgeDrawable.drawable;
      const caps = front.meshDrawable.drawable;
      const edgeMaterial = front.probeSurface.edgeDrawable.authoredMaterial;
      check(front.meshDrawable.authoredMaterial === capMaterial && edgeMaterial !== capMaterial,
        'Edge assignment replaced the maple caps');
      check(edge.resource === sharedRim.resource && caps.resource === edge.resource
        && edge.indexCount === caps.firstIndex && caps.indexCount + edge.indexCount === sharedRim.indexCount
        && above(0) === front.renderNode, 'Sweep finish split');
      checkBuffers(1, 3, 'Separate edge finish');
      front.meshRuntime.castShadows = false;
      check(!front.probeSurface.edgeDrawable.castShadows && !front.meshDrawable.castShadows, 'Split shadow setting');
      front.meshRuntime.castShadows = true;
      frontProps.applyModifications({ geometry: { capTop: false, capBottom: false } }, true);
      await ready(panels, [front]);
      await draw(2, 2);
      check(!front.probeSurface.edgeDrawable && front.meshDrawable.drawable.indexCount === edge.indexCount
        && front.meshDrawable.authoredMaterial === edgeMaterial && !front.meshDrawable.materialRuntime,
        'Uncapped trim should draw only its edge finish');
      frontProps.applyModifications({
        geometry: { capTop: true, capBottom: true }, materialId: 0, edgeMaterialId: 0,
      }, true);
      await ready(panels, [front]);
      await draw(2);
      checkBuffers(1, 1, 'Rejoined sweep finish');

      const removed = await delayReplacement(async () => {
        front.sceneObject.components.Mesh.applyModifications({ geometry: { height: 3 } }, true);
        await Promise.resolve();
        check(front.meshLoading, 'Expected replacement before component removal');
        front.sceneObject.removeComponent('Mesh');
        front.syncRenderComponent('Mesh');
        checkBuffers(1, 1, 'Removed pending component');
      });
      check(!removed.geometryLease && !front.meshDrawable && !front.meshLoading, 'Removed component returned');
      const closed = await delayReplacement(async () => {
        props.applyModifications({ geometry: { height: 4 } }, true);
        await Promise.resolve();
        check(back.meshLoading, 'Expected pending replacement on close');
        panels.dispose();
        checkBuffers(0, 0, 'Closed during replacement');
      });
      check(!closed.geometryLease && !back.meshDrawable && !back.meshLoading, 'Closed mesh returned');
    } finally {
      renderer.setOutlineMesh(null);
      shadows.render = render;
      panels.dispose();
    }
    checkBuffers(0, 0, 'Mesh prefab disposal');
    const legs = await Scene.fromDescriptor(table);
    try {
      const nodes = legs.root.children;
      await ready(legs, nodes);
      legs.renderScene();
      const [first, ...siblings] = nodes;
      const shared = first.meshDrawable.drawable;
      check(nodes.length === 4 && shared.mesh.vertexCount === 136 && shared.mesh.indexCount === 384
        && siblings.every(node => node.meshDrawable.drawable === shared), 'Saved Lathe leg sharing');
      await draw(4);
      checkBuffers(1, 1, 'Shared Lathe');
      const owner = first.sceneObject.components.Mesh;
      const profile = owner.geometry.profile.get().map(p => ({ ...p, radius: p.radius * 2 }));
      legs.setComponentProperty(first, meshFields.profile.target(owner, first), profile);
      await legs.pendingSaves;
      await ready(legs, nodes);
      check(!legs.saveErrors.size && first.meshDrawable.drawable !== shared
        && siblings.every(node => node.meshDrawable.drawable === shared), 'Lathe placement isolation');
      await draw(4, 2);
      const builds = counts.builds;
      await legs.stepSceneHistory('undo');
      await ready(legs, nodes);
      check(first.meshDrawable.drawable === shared && counts.builds === builds, 'Lathe undo failed to reuse geometry');
      await draw(4);
      checkBuffers(1, 1, 'Restored Lathe');
    } finally {
      legs.dispose();
    }
    checkBuffers(0, 0, 'Lathe prefab disposal');
    let switching;
    const lifecycle = await measureLifecycle({ counts, ownership, resetPeak }, async (cycle, snapshot) => {
      await verifyMeshRemoval({ lifetime: lifetimes[cycle], ready, draw, counts, ownership: snapshot, checkBuffers });
      switching = await verifyMeshSwitching({
        project, projectId, overflowStage, meshStage, ready, draw, counts, ownership: snapshot, renderer,
        replaceCanvas() {
          const next = canvas.cloneNode();
          renderer.setCanvas(next);
          return next;
        },
        async recreate(previousCanvas) {
          renderer.clearCanvas(previousCanvas);
          renderer = await Renderer.create(false);
          renderer.setCanvas(canvas);
          store.mainView = renderer;
          return renderer;
        },
      });
    });
    const sweeps = await verifySweepStudy({ sweepStage, ready, draw, counts, checkBuffers, resetPeak });
    const lathes = await verifyLatheStress({ latheStage, ready, draw, counts, checkBuffers });
    const rotations = await verifyRotationStress({ gallery, shapes, ready, draw, counts, checkBuffers });
    const retention = await measureRetention({ workshop, ready, draw, counts, checkBuffers });
    const stress = await verifyMeshStress({ workshop, renderer, ready, draw, counts, checkBuffers, resetPeak });
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { cycles, reloads, sweeps, rotations, lathes, retention, stress, total: counts, switching, lifecycle,
      ownership: { detached, retained, closed },
      liveAfterClose: live.size + instances.size };
  } finally {
    renderer.clearCanvas(canvas);
    restore();
  }
};
