/* global document, Event, getComputedStyle, KeyboardEvent */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import Inspector from '../../src/Inspector/Inspector';
import styles from '../../src/Inspector/ParticleSystem/ParticleSystem.module.scss';
import { store } from '../../src/State/store';
import { rendererItems, verifyParticleRenderer } from './particle-renderer.mjs';
import { verifyGradients } from './gradients.mjs';
import { verifyBursts } from './bursts.mjs';
import { verifyCurves } from './curves.mjs';
import { fixture } from './fixture.mjs';

export async function verifyParticles({ clips, check, settle, type, finish }) {
  const previous = store.project;
  const items = rendererItems();
  store.project = { clips, getAllItemsOfType: type => items.filter(item => item.type === type) };
  const server = fixture([
    { sceneObjectId: 1, type: 'ParticleSystem', props: {} },
    { sceneObjectId: 6, type: 'ParticleSystem', props: {
      emissions: { bursts: [0, 1].map(() => ({
        time: 0, count: { type: 'RandomCurve' }, cycles: 1, interval: 1, probability: 1,
      })) },
      renderer: { mode: 'Mesh', meshId: 11, materialId: 21 },
      startSpeed: { type: 'RandomCurve' },
      lifetimeColor: { color: { type: 'Gradient', gradients: [0, 1].map(() => ({
        alphaKeys: [0, 0.5, 1].map((position, id) => ({ id, position, value: 1 })),
        colorKeys: [0, 1].map(id => ({ id, position: id, value: [1, 1, 1] })),
      })) } },
      startSize: { type: 'RandomCurve', separateAxes: true, values: [{}, {}, {}] },
    } },
  ]);
  const container = document.body.appendChild(document.createElement('div'));
  const view = createRoot(container);
  const particles = node => node.sceneObject.components.ParticleSystem;
  const placements = scene => scene.root.children.map(node => node.children[0]);
  const panel = () => container.querySelector('.' + styles.particle);
  const find = selector => panel().querySelector(selector);
  const labels = name => [...panel().querySelectorAll('label')].filter(el => el.textContent === name + ':');
  const control = name => {
    const label = labels(name).at(-1);
    return label?.control ?? label?.nextElementSibling;
  };
  const enabled = name => labels(name).find(label => label.control?.type === 'checkbox').control;
  const aria = name => find('[aria-label="' + name + '"]');
  const settings = name => aria(name + ' settings');
  const blue = name => getComputedStyle(labels(name).at(-1)).color === 'rgb(96, 96, 255)';

  try {
    const scene = await server.load();
    check(scene.root, scene.treeError);
    async function select(node) {
      view.render(<Inspector key={node.id} selectedNode={node} />);
      await settle();
      check(panel(), 'Missing particle Inspector');
    }
    async function save() {
      await scene.pendingSaves;
      await settle();
      check(!scene.sceneHistoryPending, 'Particle history still locked');
    }
    async function click(element) {
      check(element && !element.disabled, 'Missing or disabled particle control');
      element.click();
      await save();
    }
    async function edit(input, ...values) {
      const start = server.writes.length;
      type(input, ...values);
      await finish(input);
      await save();
      check(server.writes.length === start + 1, 'Expected one grouped save for ' + values);
    }
    async function reject(name, value) {
      const start = server.writes.length;
      const input = control(name);
      const accepted = input.value;
      type(input, value);
      await finish(input);
      await save();
      check(input.value === accepted && server.writes.length === start, 'Invalid ' + name + ' accepted');
    }
    async function choose(name, value) {
      const select = control(name);
      select.value = value;
      check(select.value === value && !select.disabled, 'Missing particle option ' + value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await save();
    }
    async function distribution(name, mode) {
      await click(control(name).querySelector('button.dropdown-toggle'));
      const items = [...control(name).querySelectorAll('.dropdown-item')];
      await click(items.find(item => item.textContent === mode));
    }
    async function history(direction) {
      await scene.stepSceneHistory(direction);
      await save();
    }
    async function menu(name, action) {
      check(blue(name), 'Missing blue override for ' + name);
      await click(labels(name).at(-1));
      const options = [...document.querySelectorAll('div')].filter(el => !el.childElementCount);
      await click(options.find(el => el.textContent === action));
    }

    await select(scene.root);
    const root = particles(scene.root);
    await edit(control('Duration'), '1', '12');
    await history('undo');
    check(root.duration.get() === 5 && control('Duration').value === '5', 'Duration undo lost default');
    await history('redo');
    check(root.duration.get() === 12, 'Duration redo');
    await reject('Duration', '0');
    await reject('Max Particles', '1.5');
    await edit(control('Max Particles'), '84');
    await edit(control('Start Delay'), '0.5');
    await choose('Space', 'World');
    await click(control('Loop'));
    await click(enabled('Collision'));
    check(settings('Collision').getAttribute('aria-expanded') === 'false', 'Toggle expanded Collision');
    await click(settings('Collision'));
    await reject('Bounce', '1.1');
    await edit(control('Dampen'), '0.2');
    await edit(control('Bounce'), '0.4');
    await click(settings('Shape'));
    await edit(control('Angle'), '33');
    await choose('Shape', 'Sphere');
    check(!control('Angle'), 'Cone controls visible for sphere');
    await edit(control('Radius'), '4');

    let undo;
    flushSync(() => { undo = scene.stepSceneHistory('undo'); });
    check(control('Duration').readOnly && control('Bounce').readOnly && control('Radius').readOnly
      && enabled('Shape').disabled && control('Loop').disabled && control('Shape').disabled
      && control('Space').disabled && control('Lifetime').querySelector('input').readOnly
      && control('Lifetime').querySelector('button').disabled
      && control('Start Size').querySelector('input[type=checkbox]').disabled
      && control('Start Size').querySelector('[aria-label="Shared value"]').readOnly
      && control('Start Color').querySelector('button').disabled
      && aria('Start Color 1').getAttribute('aria-disabled') === 'true'
      && control('Start Size').querySelector('button').disabled, 'History did not lock particle fields');
    await undo;
    await history('redo');

    await edit(control('Gravity Modifier').querySelector('input'), '-2');
    await distribution('Lifetime', 'Random between two constants');
    const bounds = () => control('Lifetime').querySelectorAll('input');
    await edit(bounds()[1], '8', '81');
    await distribution('Lifetime', 'Curve');
    await click(control('Lifetime').querySelector('[aria-label="Curve"]'));
    const graph = document.querySelector('svg[aria-label="Curve graph"]');
    check(graph && !graph.querySelector('[aria-label="Curve 2 key 1"]'), 'Unexpected second curve in Curve mode');
    await edit(document.querySelector('[aria-label="Range start"]'), '-3');
    graph.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    check(root.lifetime.curveRange[0] === -3, 'Single curve range');
    await history('undo');
    check(root.lifetime.curveRange[0] === 0, 'Range did not undo separately');
    await history('undo');
    check(bounds()[0].value === '5' && bounds()[1].value === '81', 'Lifetime range lost on undo');
    await click(control('Start Size').querySelector('input[type=checkbox]'));
    await edit(control('Start Size').querySelector('[aria-label="Y"]'), '7');
    await click(control('Start Size').querySelector('input[type=checkbox]'));
    await history('undo');
    check(control('Start Size').querySelector('[aria-label="Y"]').value === '7', 'Separate axis lost');
    await distribution('Start Rotation', 'Random between two constants');
    const rotation = label => control('Start Rotation').querySelector('[aria-label="' + label + '"]');
    const toggleRotation = () => click(control('Start Rotation').querySelector('input[type=checkbox]'));
    await toggleRotation();
    await edit(rotation('Y Second bound'), '3', '32');
    await edit(rotation('Z First bound'), '-5');
    await toggleRotation();
    await edit(rotation('First bound'), '4');
    await toggleRotation();
    check(rotation('X First bound').value === '4' && rotation('Y Second bound').value === '32'
      && rotation('Z First bound').value === '-5', 'Shared edit overwrote hidden bounds');
    await click(settings('Size over lifetime'));
    await edit(control('Size').querySelector('[aria-label="Shared value"]'), '8');
    await click(settings('Rotation over lifetime'));
    await click(control('Angular Velocity').querySelector('input[type=checkbox]'));
    await edit(control('Angular Velocity').querySelector('[aria-label="Z"]'), '45');
    await distribution('Start Color', 'Random between two gradients');
    await history('undo');
    check(root.startColor.style === 'Constant', 'Color mode undo');
    await history('redo');
    await click(control('Start Color').querySelector('[aria-label="Gradients"]'));
    await click(document.querySelector('[aria-label="Gradient 2 alpha key 1"]'));
    await edit(document.querySelector('[aria-label="Key alpha"]'), '128');
    check(root.startColor.gradients[1].alphaKeys[0].value === 128 / 255, 'Definition gradient edit');
    await history('undo');
    check(root.startColor.gradients[1].alphaKeys[0].value === 1, 'Definition gradient undo');
    document.querySelector('[aria-label="Gradient editor"]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    await click(settings('Emissions'));
    await edit(control('Rate over time'), '6', '62');
    await click(aria('Add burst'));
    const before = server.writes.length;
    type(aria('Probability'), '2');
    await finish(aria('Probability'));
    await save();
    check(aria('Probability').value === '1' && server.writes.length === before, 'Invalid burst saved');
    await edit(aria('Cycles'), '3');
    const count = () => aria('Time').parentElement.nextElementSibling;
    await edit(count().querySelector('input'), '4', '45');
    await click(count().querySelector('button.dropdown-toggle'));
    await click([...count().querySelectorAll('.dropdown-item')]
      .find(el => el.textContent === 'Random between two curves'));
    check(count().querySelector('[aria-label="Curves"]'), 'Missing shared burst curve editor');
    await history('undo');
    check(count().querySelector('input').value === '45' && aria('Cycles').value === '3',
      'Burst count must undo through its list');
    aria('Cycles').focus();
    await settle();
    await click(aria('Delete selected burst'));
    check(!aria('Time'), 'Burst deletion');
    await history('undo');
    check(aria('Cycles').value === '3', 'Burst undo lost schedule');
    const velocity = () => enabled('Velocity over lifetime');
    await click(velocity());
    await click(settings('Velocity over lifetime'));
    await edit(control('Speed Modifier').querySelector('input'), '9');
    await click(velocity());
    await click(settings('Renderer'));
    await choose('Render Mode', 'Mesh');
    check(control('Mesh').selectedOptions[0].textContent === 'not assigned', 'Mesh selector missing');
    await choose('Mesh', '12');
    await choose('Material', '22');
    await history('undo');
    check(control('Material').value === '' && control('Mesh').value === '12', 'Material undo');
    await history('redo');
    await choose('Render Alignment', 'World');

    const saved = particles((await server.load()).root);
    check(saved.startDelay.get() === 0.5 && saved.maxPoints.get() === 84 && saved.space.get() === 'World'
      && saved.collision.dampen.get() === 0.2, 'Delay, capacity, space or dampen lost on reload');
    check(saved.duration.get() === 12 && !saved.loop.get() && saved.collision.enabled.get()
      && saved.collision.bounce.get() === 0.4, 'Common and collision fields did not reload');
    check(saved.shape.type.get() === 'Sphere' && saved.shape.sphere.radius.get() === 4
      && saved.shape.cone.angle.get() === 33, 'Shape switch lost parameters');
    check(saved.gravityModifier.value[0] === -2, 'Gravity Modifier reload');
    check(saved.lifetime.valueType === 'Random' && saved.lifetime.value[1] === 81
      && saved.startSize.separateAxes && saved.startSize.values[1].value[0] === 7
      && saved.startColor.style === 'RandomGradient', 'Distribution reload');
    check(saved.startRotation.values.map(axis => axis.value.join()).join('|') === '4,1|1,32|-5,1'
      && saved.lifetimeSize.size.values[0].value[0] === 8
      && saved.lifetimeRotation.angularVelocity.values[2].value[0] === 45, '3D distribution reload');
    const [burst] = saved.emissions.bursts.get();
    check(saved.emissions.rate.get() === 62 && burst.cycles === 3 && burst.count.value[0] === 45,
      'Emission or atomic burst reload');
    check(!saved.lifetimeVelocity.enabled.get() && saved.lifetimeVelocity.speedModifier.value[0] === 9,
      'Disabling Velocity over lifetime lost speed');
    check(saved.renderer.mode.get() === 'Mesh' && saved.renderer.renderAlignment.get() === 'World'
      && saved.renderer.meshId.get() === 12 && saved.renderer.materialId.get() === 22,
      'Renderer reload');

    const [first, second] = placements(scene);
    await select(first);
    const duration = control('Duration');
    const start = server.writes.length;
    const localDuration = particles(first).duration;
    type(duration, '-1');
    await settle();
    check(!blue('Duration') && localDuration.get() === 5, 'Invalid duration highlighted');
    type(duration, '17');
    await settle();
    check(document.activeElement === duration && localDuration.get() === 17 && blue('Duration')
      && !localDuration.override && server.writes.length === start, 'Expected preview feedback before blur');
    type(duration, '5');
    await settle();
    check(!blue('Duration') && document.activeElement === duration, 'Inherited value still highlighted');
    type(duration, '17');
    await finish(duration, 'Escape');
    await save();
    check(duration.value === '5' && !blue('Duration') && server.writes.length === start, 'Escape saved an edit');
    await reject('Start Delay', '-1');
    type(duration, '1', '17');
    duration.blur();
    await save();
    type(duration, '5');
    await settle();
    check(blue('Duration') && localDuration.override, 'Preview hid an existing override');
    await finish(duration, 'Escape');
    check(blue('Duration') && duration.value === '17' && server.writes.length === start + 1,
      'Escape cleared an existing override');
    await distribution('Lifetime', 'Random between two constants');
    check(blue('Duration') && blue('Lifetime'), 'Missing local particle overrides');
    const bound = control('Lifetime').querySelector('[aria-label="First bound"]');
    type(bound, '8');
    await finish(bound, 'Escape');
    check(bound.value === '5' && blue('Lifetime'), 'Bound cancellation lost override');
    await click(settings('Emissions'));
    await click(enabled('Emissions'));
    await reject('Rate over time', '-2');
    const rate = control('Rate over time');
    type(rate, '0');
    await settle();
    check(particles(first).emissions.runtime.emissionRate === 0 && blue('Rate over time')
      && !particles(first).emissions.rate.override, 'Live rate preview');
    await finish(rate, 'Escape');
    check(particles(first).emissions.runtime.emissionRate === 2 && !blue('Rate over time'), 'Rate cancel');
    await edit(rate, '3', '37');
    check(particles(first).emissions.runtime.emissionRate === 37 && particles(second).emissions.rate.get() === 2,
      'Particle override leaked across placements');
    await menu('Rate over time', 'Revert Override');
    check(!blue('Rate over time') && particles(first).emissions.rate.get() === 2, 'Rate revert');
    await history('undo');
    await menu('Rate over time', 'Apply to Lamp');
    const [local, sibling] = placements(await server.load()).map(particles);
    check(!blue('Rate over time') && !local.emissions.enabled.get() && sibling.emissions.enabled.get()
      && sibling.emissions.rate.get() === 37, 'Applying rate changed sibling fields');
    check(local.duration.get() === 17 && sibling.duration.get() === 5
      && local.lifetime.valueType === 'Random' && sibling.lifetime.valueType === 'Constant',
      'Particle placement edits lost or leaked after apply');
    await history('undo');
    check(blue('Rate over time') && particles(second).emissions.rate.get() === 2, 'Rate apply undo');

    await menu('Emissions', 'Revert Override');
    check(enabled('Emissions').checked && settings('Emissions').getAttribute('aria-expanded') === 'true'
      && blue('Rate over time'), 'Module menu collapsed settings or changed rate');
    await click(settings('Collision'));
    await reject('Dampen', '-0.1');
    await edit(control('Bounce'), '0.3');
    await click(settings('Shape'));
    await reject('Radius', '-1');
    await edit(control('Angle'), '3', '39');
    await edit(control('Radius'), '2');
    await menu('Angle', 'Apply to Lamp');
    check(!blue('Angle') && blue('Radius') && particles(second).shape.cone.angle.get() === 39
      && particles(second).shape.cone.originRadius.get() === 1, 'Applying angle changed cone radius');
    await history('undo');
    check(blue('Angle') && particles(second).shape.cone.angle.get() === 25, 'Shape apply undo');
    await menu('Radius', 'Revert Override');
    check(!blue('Radius') && blue('Angle') && control('Radius').value === '1', 'Cone radius revert');
    await choose('Shape', 'Sphere');
    await edit(control('Radius'), '4');
    await choose('Shape', 'Hemisphere');
    check(!blue('Radius') && control('Radius').value === '1', 'Sphere override leaked into hemisphere');
    await edit(control('Radius'), '6');
    await menu('Radius', 'Revert Override');
    await choose('Shape', 'Box');
    check(!control('Radius') && !control('Angle'), 'Box exposed another shape’s parameters');
    await choose('Shape', 'Sphere');
    check(blue('Radius') && control('Radius').value === '4', 'Hidden sphere radius lost');
    const [changed, unchanged] = placements(await server.load()).map(particles);
    check(changed.shape.cone.angle.get() === 39 && changed.shape.sphere.radius.get() === 4
      && changed.collision.bounce.get() === 0.3 && unchanged.shape.type.get() === 'Cone'
      && !unchanged.collision.bounce.override, 'Shape or collision placement reload');

    const focused = control('Duration');
    const prior = server.writes.length;
    type(focused, '123');
    await select(second);
    check(!blue('Duration') && document.activeElement !== focused && control('Duration').value === '5'
      && particles(first).duration.get() === 17 && server.writes.length === prior,
      'Switching nested placements retained an unfinished preview');
    await select(first);
    const rotationInput = rotation('Shared value');
    const beforeRotation = server.writes.length;
    type(rotationInput, '8', '82');
    await settle();
    check(blue('Start Rotation') && scene.undoSceneLabel.includes('Start Rotation')
      && !particles(first).startRotation.override && server.writes.length === beforeRotation, '3D draft feedback');
    await finish(rotationInput, 'Escape');
    await settle();
    check(rotationInput.value === '1' && !blue('Start Rotation') && server.writes.length === beforeRotation,
      '3D draft cancellation');
    await verifyParticleRenderer({
      items, scene, server, first, second, control, blue, check, settle, click, history, menu,
      choose, settings, save, aria,
    });
    await verifyGradients({
      scene, server, first, second, control, blue, check, settle, click, history, menu, edit, type, finish,
      select, distribution, settings, save,
    });
    await verifyBursts({
      scene, server, first, second, blue, check, settle, click, history, menu, edit, type, finish,
      select, settings, save, aria,
    });
    await verifyCurves({
      scene, server, first, second, control, blue, check, settle, click, history, menu, edit, type, finish, select,
    });
  } finally {
    view.unmount();
    container.remove();
    store.project = previous;
  }
}
