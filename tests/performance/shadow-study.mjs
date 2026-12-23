/* global window, performance, crypto */
import { gpu } from '../../src/Renderer/Gpu';
import { check } from '../inspector/input.mjs';
import { shadowAudit } from './shadow-audit.mjs';
import { createViewport, drawable, names, waitForMeshes } from './room-fixture.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { build } from './fixture-arena.mjs';
import { loads, seed } from './arena-model.mjs';

function translate(node, axis, by) {
  const runtime = node.transformRuntime;
  const position = [...runtime.position];
  position[axis] += by;
  const pose = runtime.beginPosePreview();
  check(pose?.update(position, runtime.rotation), 'Preview unavailable');
  return () => pose.release();
}

window.studyRoomShadows = async reference => {
  const room = await openProjectRoom(22, 261);
  const { renderer, study, device, draw, copy } = room;
  const { scene } = study;
  const find = name => scene.root.children.find(n => n.sceneObject.name.get() === name);
  const table = find('Coffee table');
  const bench = find('Piano bench');
  const lamp = find('Entrance fixture 3000 K');
  const fixed = [...study.nodes, lamp].filter(n => n !== table && !n.isAncestor(table));
  const caster = fixed.find(n => n.isAncestor(bench) && drawable(n)?.castShadows);
  const box = fixed.find(n => n.meshRuntime?.geometry.type === 'box' && drawable(n).castShadows);
  const audit = shadowAudit(renderer, device, reference);
  const sample = name => audit.frame(name, async () => {
    await draw(true);
    return copy.toDataURL();
  });
  const mark = (node, value) => node.sceneObject.updateComponent('Transform', { static: value }, false);
  const { position: [x, y, z], rotation } = table.transformRuntime;
  let pose;
  const move = dx => check(pose.update([x + dx, y, z], rotation), 'Table pose lost');
  try {
    study.select(names[2]);
    scene.bindActiveProbe({ activeProbe: null, activeProbeRevision: scene.activeProbeRevision });
    check(caster && box && !renderer.probeBinding && !renderer.indirectLighting, 'Wrong room fixture');
    await sample('cold');
    await sample('idle');
    const webp = Uint8Array.fromBase64(copy.toDataURL('image/webp', 0.97).split(',')[1]);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', webp)).toHex();
    pose = table.transformRuntime.beginPosePreview();
    for (const mode of ['movable', 'static']) {
      if (mode === 'static') {
        for (const node of fixed) mark(node, true);
        await sample('mark');
      }
      for (const [i, dx] of [0.15, -0.15, 0.075, 0].entries()) {
        move(dx);
        await sample(mode + i);
      }
    }
    const geometry = box.meshRuntime.geometry;
    async function reshape(shape) {
      const old = drawable(box).drawable.vertexBuffer;
      box.meshRuntime.setGeometry(shape);
      await waitForMeshes([box], performance.now());
      check(drawable(box).drawable.vertexBuffer !== old, 'Expected replacement geometry');
    }
    const cases = {
      caster: () => translate(caster, 0, 0.2),
      ancestor: () => translate(bench, 0, 0.25),
      light: () => translate(lamp, 2, 0.1),
      hidden: () => {
        table.transformRuntime.enabled = false;
        return () => { table.transformRuntime.enabled = true; };
      },
      casting: () => {
        drawable(caster).castShadows = false;
        return () => { drawable(caster).castShadows = true; };
      },
      geometry: async () => {
        await reshape({ ...geometry, width: geometry.width * 1.25 });
        return () => reshape(geometry);
      },
      eligibility: () => {
        mark(caster, false);
        check(!caster.renderNode.isStatic, 'Static flag not removed');
        return () => mark(caster, true);
      },
    };
    for (const [name, change] of Object.entries(cases)) {
      move(0.15);
      await sample(name + 'Prime');
      move(0);
      await sample(name + 'Warm');
      check(caster.renderNode.isStatic, 'Lost static caster');
      const restore = await change();
      await sample(name);
      await sample(name + 'Hold');
      await restore();
      await sample(name + 'Restore');
      await sample(name + 'Settled');
    }
    pose.release();
    for (const node of fixed) mark(node, false);
    await sample('unmark');
    await sample('restored');
    check(!scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length, 'Changed room history');
    return { hash, fixed: fixed.length, reference, frames: audit.frames, adapter: device.adapterInfo.architecture };
  } finally {
    pose?.release();
    audit.close();
    await room.close();
  }
};

window.studyArenaShadows = async reference => {
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  device.pushErrorScope('validation');
  renderer.camera.offset = 16;
  renderer.camera.rotateX = -50;
  // Freeze only the light so a changing projection cannot hide stale actor depth.
  const scene = await build(renderer, loads.stress, { fixedScenery: true, stationaryLights: true });
  const audit = shadowAudit(renderer, device, reference);
  try {
    for (let tick = 0; tick <= 120; tick++) {
      await audit.frame(tick, async () => {
        await renderer.renderFrame(tick * 1000 / 60, 1 / 60);
        return canvas.toDataURL();
      });
    }
    const end = scene.inspect();
    return { frames: audit.frames, reference, seed, load: loads.stress, end, bursts: scene.bursts,
      hits: scene.model.actors.map(actor => actor.hits), adapter: device.adapterInfo.architecture };
  } finally {
    audit.close();
    scene.dispose();
    await device.queue.onSubmittedWorkDone();
    const error = await device.popErrorScope();
    check(!error, error?.message);
  }
};
