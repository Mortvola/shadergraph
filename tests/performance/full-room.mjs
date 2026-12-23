/* global crypto */
import { names } from './room-fixture.mjs';

export async function setup(room) {
  const { study, draw } = room;
  const { scene } = study;
  const find = name => scene.root.children.find(n => n.sceneObject.name.get() === name);
  const table = find('Coffee table');
  study.select(names[2]);
  await draw();
  for (const n of [...study.nodes, find('Entrance fixture 3000 K')]) {
    if (n !== table && !n.isAncestor(table)) n.sceneObject.updateComponent('Transform', { static: true }, false);
  }
  await draw();
  return table;
}

export async function digest(url) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.fromBase64(url.split(',')[1]))).toHex();
}
