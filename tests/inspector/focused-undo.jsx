/* global document, KeyboardEvent */
import { createRoot } from 'react-dom/client';
import AnimationDock from '../../src/AnimationEditor/AnimationDock';
import Inspector from '../../src/Inspector/Inspector';
import SceneToolbar from '../../src/Scene/SceneToolbar';
import { store } from '../../src/State/store';
import { fixture } from './fixture.mjs';

export async function verifyFocusedUndo({ clips, check, settle, type, finish }) {
  const project = store.project;
  store.project = { clips, getAllItemsOfType: () => [] };
  const server = fixture([
    { sceneObjectId: 6, type: 'ParticleSystem', props: {} },
    { sceneObjectId: 6, type: 'AnimationPlayer', props: { clips: [], speed: 1 } },
  ]);
  const scene = await server.load();
  const node = scene.root.children[0].children[0];
  const { ParticleSystem: particles, AnimationPlayer: player } = node.sceneObject.components;
  const container = document.body.appendChild(document.createElement('div'));
  const view = createRoot(container);
  const input = name => [...container.querySelectorAll('label')].find(el => el.textContent === name + ':').control;
  const button = action => container.querySelector('button[aria-label^="' + action + ' "]');
  const undo = () => button('Undo');
  const redo = () => button('Redo');
  async function click(button) {
    check(!button.disabled, 'Disabled ' + button.title);
    button.click();
    await scene.pendingSaves;
    await settle();
  }

  try {
    view.render(<>
      <SceneToolbar scene={scene} />
      <AnimationDock node={node} project={store.project} open={false} viewport={null}>
        <Inspector selectedNode={node} />
      </AnimationDock>
    </>);
    await settle();
    const duration = () => input('Duration');
    check(undo().disabled && redo().disabled, 'Expected empty scene history');
    for (const invalid of ['-1', '', '9x']) {
      type(duration(), '9', invalid);
      await settle();
      check(undo().disabled && particles.duration.get() === 5, 'Invalid text retained a prior edit');
    }
    type(duration(), '1', '12');
    await settle();
    check(document.activeElement === duration() && !undo().disabled && undo().title.includes('Duration')
      && !server.writes.length && !particles.duration.override, 'Focused preview must enable Undo before saving');
    const key = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
    duration().dispatchEvent(key);
    check(!key.defaultPrevented && !server.writes.length, 'Scene history intercepted native text undo');
    type(duration(), '5');
    await settle();
    check(undo().disabled, 'Restoring the original value must clear pending Undo');
    type(duration(), '12');
    await finish(duration(), 'Escape');
    check(undo().disabled && !server.writes.length, 'Cancel created history');
    type(duration(), '1', '12');
    await settle();
    await click(undo());
    check(undo().disabled && !redo().disabled && duration().value === '5' && !particles.duration.override,
      'One click should undo the entire first edit');
    type(duration(), '9');
    await settle();
    check(!undo().disabled && redo().disabled, 'Changed preview must suspend Redo');
    await finish(duration(), 'Escape');
    check(undo().disabled && !redo().disabled, 'Cancel must restore Redo');
    await click(redo());
    check(duration().value === '12' && particles.duration.override, 'Redo lost the focused edit');

    // Simulate browsers where pointer down blurs the field before click.
    type(duration(), '24');
    await settle();
    check(undo().title.includes('Duration'), 'Existing override must own the next Undo');
    undo().focus();
    await click(undo());
    check(duration().value === '12' && particles.duration.override && !undo().disabled,
      'Undo skipped the current edit and consumed older history');
    await click(redo());
    check(duration().value === '24', 'Redo lost the replacement override');

    const speed = () => container.querySelector('[aria-label="Player speed"]');
    const prior = server.writes.length;
    type(speed(), '2', '2.5');
    await settle();
    check(undo().title.includes('Speed') && player.speed.get() === 1 && server.writes.length === prior,
      'Speed must participate in history without changing playback');
    type(speed(), '0');
    await settle();
    check(!undo().title.includes('Speed') && player.speed.get() === 1, 'Invalid Speed retained a prior edit');
    type(speed(), '2.5');
    await settle();
    await click(undo());
    check(speed().value === '1' && !player.speed.override && duration().value === '24', 'Speed undo');
    await click(redo());
    check(player.speed.get() === 2.5 && speed().value === '2.5', 'Speed redo');
  } finally {
    view.unmount();
    container.remove();
    store.project = project;
  }
}
