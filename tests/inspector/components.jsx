/* global document, Event, getComputedStyle */
import { createRoot } from 'react-dom/client';
import Http from '../../src/Http/src';
import { materialValues } from '../../src/Animation/Material';
import Playback from '../../src/Animation/Playback';
import Inspector from '../../src/Inspector/Inspector';
import AnimationDock from '../../src/AnimationEditor/AnimationDock';
import { store } from '../../src/State/store';
import { geometryManager } from '../../src/Renderer/GeometryManager';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import { fixture } from './fixture.mjs';

export async function verifyComponents({ clips, check, settle, field, type, finish }) {
  const materials = [{ itemId: 10, name: 'Brass' }, { itemId: 11, name: 'Glass' }];
  const project = { clips, getAllItemsOfType: () => materials };
  store.project = project;
  // This fixture exercises the material selector without a GPU or asset server.
  const acquire = geometryManager.acquireCube;
  const acquireMesh = geometryManager.acquireMesh;
  const get = materialManager.get;
  const error = materialManager.getRenderError;
  const animated = materialManager.animatedValues;
  materialManager.animatedValues = () => ({});
  geometryManager.acquireCube = () => ({ batch: {}, release() {} });
  materialManager.get = async () => ({});
  materialManager.getRenderError = id => id === 11 ? 'Glass failed to compile' : undefined;
  const server = fixture([
    { sceneObjectId: 1, type: 'Cube', props: {} },
    { sceneObjectId: 6, type: 'Camera', props: {} },
    { sceneObjectId: 6, type: 'Cube', props: { materialId: 10 } },
    { sceneObjectId: 4, type: 'AnimationPlayer', props: {
      autoplay: null, speed: 1, machine: {
        enabled: true, entry: 'a', states: [{ id: 'a', name: 'Slide', clipId: 1, x: 0, y: 0 }],
        transitions: [], parameters: [{ id: 'p', name: 'Amount', value: 1 }], layers: [],
      },
    } },
    { sceneObjectId: 6, type: 'AnimationPlayer', props: {
      autoplay: 1, speed: 1,
    } },
  ]);
  const scene = await server.load();
  const container = document.body.appendChild(document.createElement('div'));
  const view = createRoot(container);
  async function select(node, playback, open = false) {
    view.render(<AnimationDock project={project} node={node} playback={playback} open={open} viewport={null}>
      <Inspector selectedNode={node} />
    </AnimationDock>);
    await settle();
  }
  const input = name => container.querySelector('[aria-label="' + name + '"]');
  const blue = name => getComputedStyle(field(name)).color === 'rgb(96, 96, 255)';
  const button = text => [...container.querySelectorAll('button')].find(el => el.textContent === text);
  async function save() {
    await scene.pendingSaves;
    await settle();
  }
  async function choose(control, value) {
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
    await save();
  }
  async function rejectAutoplay(node, method) {
    const player = node.sceneObject.components.AnimationPlayer;
    const before = JSON.stringify(player.toDescriptor(true));
    const undo = scene.sceneUndo.length;
    const send = Http[method];
    let attempts = 0;
    Http[method] = async () => {
      attempts++;
      throw new Error('Rejected autoplay edit');
    };
    try {
      await choose(input('Autoplay'), '');
    } finally {
      Http[method] = send;
    }
    check(attempts === 1 && [...scene.saveErrors.values()].some(error => error.includes('Rejected autoplay edit')),
      'Expected a single rejected autoplay edit');
    check(scene.sceneUndo.length === undo
      && JSON.stringify(player.toDescriptor(true)) === before
      && player.autoplay.get() === 1 && input('Autoplay').value === '1',
    'Rejected autoplay edit changed the player, its local overrides or history');
  }
  async function revert(name) {
    field(name).click();
    await settle();
    const action = [...document.querySelectorAll('div')].find(el => el.textContent === 'Revert Override');
    check(action, 'Missing Revert for ' + name);
    action.click();
    await save();
  }
  try {
    await select(scene.root);
    const material = () => field('Material').control;
    await choose(material(), '11');
    check(scene.root.cubeRuntime.materialId === 11 && container.textContent.includes('Glass failed to compile'),
      'Material selection or error display failed');
    await choose(material(), '');
    check(scene.root.sceneObject.components.Cube.materialId.get() === undefined, 'Base material must clear');
    input('Enabled').click();
    await save();
    const [first, sibling] = scene.root.children.map(n => n.children[0]);
    await select(first);
    check(input('Enabled').checked && !first.active && input('Enabled').closest('[title]')?.title.includes('parent'),
      'Disabled ancestor obscured local activation');
    await scene.stepSceneHistory('undo');
    await settle();
    input('Enabled').click();
    await save();
    check(!first.active && sibling.active && blue('Enabled'), 'Activation leaked to another placement');
    await revert('Enabled');
    check(first.active && !blue('Enabled'), 'Activation revert failed');
    await choose(material(), '');
    check(first.sceneObject.components.Cube.materialId.get() === 0 && blue('Material')
      && sibling.cubeRuntime.materialId === 10, 'Default lit override must be explicit and local');
    await revert('Material');
    check(material().value === '10' && !blue('Material'), 'Material did not revert to Brass');

    const camera = first.cameraRuntime;
    check(field('Color Pipeline').control.value === 'Legacy', 'Missing camera compatibility default');
    await choose(field('Color Pipeline').control, 'Linear HDR');
    check(blue('Color Pipeline') && camera.colorPipeline === 'Linear HDR'
      && sibling.cameraRuntime.colorPipeline === 'Legacy', 'Camera color override leaked');
    check(field('Exposure Mode').control.value === 'Manual', 'Camera exposure mode default');
    await choose(field('Exposure Mode').control, 'Automatic');
    check(blue('Exposure Mode') && camera.exposureMode === 'Automatic'
      && sibling.cameraRuntime.exposureMode === 'Manual', 'Camera exposure mode override leaked');
    check(field('Tone Mapping').control.value === 'None', 'Camera tone mapping default');
    await choose(field('Tone Mapping').control, 'Reinhard Shoulder');
    check(blue('Tone Mapping') && camera.toneMapping === 'Reinhard Shoulder'
      && sibling.cameraRuntime.toneMapping === 'None', 'Camera tone mapping override leaked');
    for (const [label, value] of [['White Balance (K)', '3000'], ['Tint', '-7.5']]) {
      const input = field(label).control;
      type(input, value);
      await finish(input);
      await save();
      check(blue(label), 'Missing override for ' + label);
    }
    check(camera.whiteBalanceK === 3000 && camera.tint === -7.5
      && sibling.cameraRuntime.whiteBalanceK === 6500 && sibling.cameraRuntime.tint === 0, 'Camera white balance leaked');
    const exposure = field('Exposure (EV)').control;
    type(exposure, '-1.5');
    await finish(exposure);
    await save();
    check(blue('Exposure (EV)') && camera.exposureEV === -1.5 && sibling.cameraRuntime.exposureEV === 0,
      'Camera exposure override leaked');
    await choose(field('Color Pipeline').control, 'Legacy');
    check(!field('White Balance (K)') && !field('Tint') && camera.whiteBalanceK === 3000 && camera.tint === -7.5,
      'Legacy must preserve inactive white balance');
    check(!field('Exposure Mode') && camera.exposureMode === 'Automatic', 'Legacy discarded automatic exposure');
    check(!field('Tone Mapping') && camera.toneMapping === 'Reinhard Shoulder', 'Legacy discarded tone mapping');
    check(!field('Exposure (EV)') && camera.exposureEV === -1.5, 'Legacy discarded exposure');
    await choose(field('Color Pipeline').control, 'Linear HDR');
    await revert('Exposure Mode');
    check(!blue('Exposure Mode') && camera.exposureMode === 'Manual', 'Exposure mode revert');
    await revert('Tint');
    await revert('White Balance (K)');
    check(camera.whiteBalanceK === 6500 && camera.tint === 0, 'White balance revert');
    await revert('Tone Mapping');
    check(!blue('Tone Mapping') && camera.toneMapping === 'None', 'Tone mapping revert');
    await revert('Exposure (EV)');
    check(camera.exposureEV === 0 && !blue('Exposure (EV)'), 'Exposure revert');
    await revert('Color Pipeline');
    check(camera.colorPipeline === 'Legacy' && !blue('Color Pipeline'), 'Color pipeline revert');
    check(camera.fieldOfView === 45 && !field('Orthographic Size'), 'Perspective lens fields');
    await choose(field('Projection').control, 'Orthographic');
    check(blue('Projection') && !field('Field of View (°)') && field('Orthographic Size').control.value === '5',
      'Orthographic lens fields');
    const near = field('Near Clip').control;
    type(near, '-4');
    await finish(near);
    await save();
    check(blue('Near Clip') && camera.nearClip === -4 && sibling.cameraRuntime.nearClip === 0.1,
      'Camera clip edit leaked across placements');
    await choose(field('Projection').control, 'Perspective');
    check(camera.projection === 'Orthographic', 'Invalid perspective switch');
    await revert('Near Clip');
    await revert('Projection');
    check(camera.projection === 'Perspective' && camera.nearClip === 0.1 && !blue('Near Clip'), 'Camera revert');
    const speed = () => input('Player speed');
    const player = first.sceneObject.components.AnimationPlayer;
    const before = server.writes.length;
    type(speed(), '0');
    await settle();
    check(!blue('Speed'), 'Invalid speed highlighted');
    await finish(speed());
    type(speed(), '3');
    await settle();
    check(blue('Speed') && document.activeElement === speed() && !player.speed.override
      && player.speed.get() === 1, 'Speed must show the pending override without changing playback');
    await finish(speed(), 'Escape');
    check(!blue('Speed'), 'Escape kept speed highlighted');
    check(speed().value === '1' && server.writes.length === before, 'Invalid or canceled speed persisted');
    type(speed(), '2.5');
    check(player.speed.get() === 1, 'Speed must commit on blur');
    await finish(speed());
    await save();
    check(player.speed.get() === 2.5 && blue('Speed') && !button('State machine…'), 'Prefab speed or machine access');
    await choose(input('Autoplay'), '');
    check(blue('Autoplay') && player.autoplay.get() === null, 'Explicit autoplay Off');
    await revert('Autoplay');
    check(input('Autoplay').value === '1' && !blue('Autoplay'), 'Autoplay revert');
    await choose(input('Autoplay'), '');
    await choose(input('Autoplay'), '1');
    check(blue('Autoplay'), 'Matching an inherited clip cleared the local override');
    await rejectAutoplay(first, 'put');
    const beforePreview = server.writes.length;
    const undo = scene.sceneUndo.length;
    clips.register({ id: 2, projectId: 1, revision: 0, descriptor: clips.find(1).clip }, 'Walk');
    await settle();
    const direct = new Playback(scene.root, clips);
    await select(first, direct);
    await choose(input('Player clip'), '-1');
    await choose(input('Player clip'), '2');
    button('Play in scene').click();
    await settle();
    check(direct.status(player)?.clipId === 2 && input('Autoplay').value === '1',
      'Direct playback should use the preview clip without replacing autoplay');
    direct.stop();
    await settle();
    clips.remove(2);
    check(!button('Unassign') && !button('Assign clip') && server.writes.length === beforePreview
      && scene.sceneUndo.length === undo && player.autoplay.get() === 1, 'Preview changed the player');
    const reopened = await server.load();
    check(reopened.root.children[0].children[0].sceneObject.components.AnimationPlayer.speed.get() === 2.5
      && sibling.sceneObject.components.AnimationPlayer.speed.get() === 1, 'Nested player speed persistence');
    await select(scene.root);
    check(button('State machine…'), 'Definition must expose the machine editor');
    await rejectAutoplay(scene.root, 'patch');
    const count = server.writes.length;
    await choose(input('Autoplay'), '');
    check(!input('Autoplay').disabled && server.writes.length === count + 1
      && server.writes.at(-1).endsWith('/property'), 'Autoplay must save one field');
    await scene.stepSceneHistory('undo');
    await settle();
    check(input('Autoplay').value === '1', 'Undo did not restore autoplay');

    const assembly = reopened.root.children[0];
    const playback = new Playback(reopened.root, clips);
    const prior = server.writes.length;
    playback.seek(0);
    await select(assembly, playback);
    const parameter = container.querySelector('input[title="Live parameter (session only)"]');
    check(parameter && !input('Autoplay') && !button('State machine…'), 'Unexpected machine controls');
    type(parameter, '7');
    parameter.blur();
    await settle();
    await reopened.pendingSaves;
    const machine = assembly.sceneObject.components.AnimationPlayer;
    const status = playback.status(machine);
    check(status.timeline.parameters(status.elapsed).get('p') === 7 && machine.machine.get().parameters[0].value === 1
      && !reopened.canUndoScene && server.writes.length === prior, 'Live parameter changed authored state');
    playback.stop();

    await select(reopened.root, undefined, true);
    input('Preview on selected object').click();
    await settle();
    input('Enabled').click();
    await settle();
    const key = container.querySelector('button[aria-label^="Key preview object active"]');
    check(key, 'Missing activation key control');
    key.click();
    await settle();
    await clips.find(1).flush();
    const track = clips.find(1).clip.tracks.find(entry => entry.target.property === 'enabled');
    check(track?.channels.x[0].value === 0 && reopened.root.sceneObject.components.Transform.enabled.get()
      && !reopened.canUndoScene && server.writes.length === prior + 1
      && server.writes.at(-1) === '/api/animation-clips/1',
      'Keying activation must change only the clip');

    geometryManager.acquireMesh = geometryManager.acquireCube;
    materialManager.animatedValues = (slot, id, runtime) => materialValues(slot, 4, {
      properties: [{ propertyId: 'strength', name: 'Strength', dataType: 'float', value: 0.75 }],
    }, [], runtime);
    const meshServer = fixture([{ sceneObjectId: 1, type: 'Mesh', props: { materialId: 10 } }]);
    const meshScene = await meshServer.load();
    await select(meshScene.root, undefined, true);
    input('Preview on selected object').click();
    await settle();
    const strength = input('Preview material · strength');
    check(strength?.value === '0.75' && !strength.readOnly, 'Missing Mesh material preview field');
    container.querySelector('button[aria-label^="Key preview material · strength"]').click();
    await settle();
    await clips.find(1).flush();
    const keyed = clips.find(1).clip.tracks.find(entry => entry.target.property === 'material:Mesh:4:float:strength');
    check(keyed?.target.component === 'Mesh' && keyed.channels.x[0].value === 0.75 && !meshScene.canUndoScene
      && meshServer.writes.join() === '/api/animation-clips/1', 'Mesh parameter must key only the clip');
  } finally {
    view.unmount();
    container.remove();
    geometryManager.acquireCube = acquire;
    geometryManager.acquireMesh = acquireMesh;
    materialManager.get = get;
    materialManager.getRenderError = error;
    materialManager.animatedValues = animated;
  }
}
