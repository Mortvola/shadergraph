/* global window, crypto */
import Drawable from '../../src/Renderer/Drawables/Drawable';
import { check } from '../inspector/input.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { motion } from './sustained-room.mjs';
import { names } from './room-fixture.mjs';

import { full } from './full-uploads.mjs';

window.uploadPilot = async smoke => {
  const room = await openProjectRoom(22, 261);
  const { study, renderer, device, draw } = room;
  const { scene } = study;
  const original = Drawable.prototype.uploadInstances;
  const circles = renderer.uploadCircles;
  const empty = new Uint32Array(renderer.frameBindGroup.buffer[6].size / 4);
  const legacy = () => device.queue.writeBuffer(renderer.frameBindGroup.buffer[6], 0, empty);
  const trials = [];
  try {
    study.select(names[2]);
    const table = scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table');
    const before = await draw(true);
    for (let block = 0; block < (smoke ? 1 : 6); block++) {
      const order = ['full', 'range', 'repeat'];
      const rotated = order.slice(block % 3).concat(order.slice(0, block % 3));
      for (const mode of block % 2 ? rotated.reverse() : rotated) {
        Drawable.prototype.uploadInstances = mode === 'range' ? original : full;
        renderer.uploadCircles = mode === 'range' ? circles : legacy;
        const trial = await motion(room, table.transformRuntime, 'still', smoke ? 8 : 120, smoke ? 32 : 600);
        check(before === await draw(true), 'Changed still image');
        trials.push({ block, variant: mode, ...trial });
      }
    }
    check(!scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length, 'Changed history');
    const image = Uint8Array.fromBase64(before.split(',')[1]);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', image)).toHex();
    return { hash, adapter: device.adapterInfo.architecture, trials };
  } finally {
    Drawable.prototype.uploadInstances = original;
    renderer.uploadCircles = circles;
    await room.close();
  }
};
