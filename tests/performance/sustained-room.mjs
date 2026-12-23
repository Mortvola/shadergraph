/* global window, crypto */
import { check } from '../inspector/input.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { counters } from './render-counters.mjs';
import { samplePlayback } from './sustained-playback.mjs';
import { order } from './sustained-plan.mjs';

export async function motion({ renderer, device, draw }, transform, mode, warmup, frames, extraPasses) {
  const [x, y, z] = transform.position;
  const rotation = [...transform.rotation];
  renderer.playback.play();
  const pose = transform.beginPosePreview();
  const edit = mode === 'still' ? () => {} : i =>
    check(pose.update([x + 0.075 * (1 - Math.cos(i * Math.PI / 30)), y, z], rotation), 'Lost pose');
  try {
    const trial = await samplePlayback({ renderer, device }, edit, mode, warmup, frames, extraPasses);
    edit(29);
    await draw();
    const writes = await counters(device.queue, () => { edit(0); return draw(); });
    return { ...trial, writes };
  } finally {
    pose.release();
    renderer.playback.stop();
  }
}

window.sustainedRoom = async (blocks, warmup, frames) => {
  const room = await openProjectRoom(22, 261);
  const { study, renderer, draw, device } = room;
  const { scene } = study;
  const find = name => scene.root.children.find(n => n.sceneObject.name.get() === name);
  const table = find('Coffee table');
  const fixed = [...study.nodes, find('Entrance fixture 3000 K')].filter(n => n !== table && !n.isAncestor(table));
  const saved = { activeProbe: scene.activeProbe, activeProbeRevision: scene.activeProbeRevision };
  const trials = [];
  try {
    study.select(names[2]);
    await draw();
    for (let block = 0; block < blocks; block++) for (const mode of order(block)) {
      const assigned = mode === 'assigned' || mode === 'refreshed';
      scene.bindActiveProbe({ ...saved, activeProbe: null });
      await draw();
      if (assigned) scene.bindActiveProbe(saved);
      if (mode === 'static' || trials.at(-1)?.mode === 'static') {
        for (const node of fixed) node.sceneObject.updateComponent('Transform', { static: mode === 'static' }, false);
      }
      await draw();
      if (mode === 'refreshed') await scene.probeRuntime.refresh();
      check(!!scene.activeProbeNode === assigned && !!renderer.probeBinding === (mode === 'refreshed')
        && !renderer.indirectLighting, 'Unexpected lighting');
      const before = await draw(true);
      const trial = await motion(room, table.transformRuntime, mode, warmup, frames);
      check(before === await draw(true), 'Playback changed frame');
      check(!scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length, 'Changed history');
      const image = Uint8Array.fromBase64(before.split(',')[1]);
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', image)).toHex();
      trials.push({ block, hash, ...trial });
    }
    return { blocks, warmup, frames, adapter: device.adapterInfo.architecture, camera: scene.defaultCamera.nodeId,
      placements: study.nodes.length, size: [room.copy.width, room.copy.height], trials };
  } finally {
    await room.close();
  }
};
