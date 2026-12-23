/* global window */
import { check } from '../inspector/input.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { setup, digest } from './full-room.mjs';
import { motion } from './sustained-room.mjs';

window.indirectStudy = async (timed) => {
  const room = await openProjectRoom(22, 261);
  const { renderer, study: { scene }, draw, device } = room;
  const trials = [];
  try {
    const table = await setup(room);
    const direct = await digest(await draw(true));
    await scene.indirectRuntime.bake('Full');
    check(scene.indirectRuntime.status === 'Ready', scene.indirectRuntime.error || 'Bake failed');
    const full = await digest(await draw(true));
    const { indirect, onIndirectFrame } = renderer;
    try {
      for (let block = 0; block < 6; block++) {
        const modes = timed ? ['plain', 'static', 'full', 'repeat'] : ['static','full','repeat'];
        if (block % 2) modes.reverse();
        for (const mode of modes) {
          // Keep the same allocation warm across trials. Bypass the whole binding for direct.
          renderer.indirect = mode === 'full' ? indirect : undefined;
          renderer.onIndirectFrame = mode === 'full' ? onIndirectFrame : undefined;
          await draw();
          const trial = await motion(room, table.transformRuntime, timed ? mode : 'plain', 120, 600,
            mode === 'full' ? ['Lightmap receivers'] : []);
          const hash = await digest(await draw(true));
          check(hash === (mode === 'full' ? full : direct) && !renderer.probeBinding, 'Changed frame');
          check(!scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length,'Unexpected edit');
          trials.push({ block, hash, ...trial, mode });
        }
      }
    } finally {
      Object.assign(renderer, { indirect, onIndirectFrame });
    }
    return { adapter: device.adapterInfo.architecture, direct, full, trials };
  } finally {
    await room.close();
  }
};
