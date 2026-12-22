/* global window */
import { check } from '../inspector/input.mjs';
import { openProjectRoom } from './environment-room.mjs';
import { names } from './room-fixture.mjs';
import { time } from './receiver-study.mjs';

// Hold finishes and direct lighting fixed. Vary reflection sampling,
// probe assignment and static shadow reuse one at a time.
window.tableIsolation = async () => {
  const room = await openProjectRoom(22, 261);
  const { study, renderer, draw } = room;
  const { scene } = study;
  const find = name => scene.root.children.find(n => n.sceneObject.name.get() === name);
  const table = find('Coffee table');
  const fixed = [...study.nodes, find('Entrance fixture 3000 K')].filter(n => n !== table && !n.isAncestor(table));
  const saved = { activeProbe: scene.activeProbe, activeProbeRevision: scene.activeProbeRevision };
  const trials = [];
  try {
    study.select(names[2]);
    await draw();
    const reference = await draw(true);
    const order = ['refreshed', 'assigned', 'unassigned', 'static'];
    for (const mode of [...order, ...order.toReversed()]) {
      const previous = trials.at(-1)?.mode;
      if (mode !== previous) {
        if (previous === 'refreshed' || mode === 'unassigned') {
          scene.bindActiveProbe({ ...saved, activeProbe: null });
          await draw();
        }
        if (mode === 'assigned') scene.bindActiveProbe(saved);
        if (mode === 'refreshed') {
          await scene.probeRuntime.refresh();
          check(scene.probeRuntime.status === 'Ready', 'Probe failed');
        }
        if (mode === 'static' || previous === 'static') {
          for (const node of fixed) node.sceneObject.updateComponent('Transform', { static: mode === 'static' }, false);
        }
      }
      const refreshed = mode === 'refreshed';
      check(!!scene.activeProbeNode === (mode === 'assigned' || refreshed), 'Unexpected probe selection');
      check(!renderer.indirectLighting && !!renderer.probeBinding === refreshed, 'Unexpected lighting');
      await draw();
      const before = await draw(true);
      check((before !== reference) === refreshed, 'Unexpected table reflection');
      const result = await time(room, table.transformRuntime, true);
      check(before === await draw(true), 'Playback changed output');
      check(!scene.editRevision && !scene.sceneUndo.length && !scene.sceneRedo.length, 'Changed history');
      trials.push({ mode, ...result });
    }
    return { trials };
  } finally {
    await room.close();
  }
};
