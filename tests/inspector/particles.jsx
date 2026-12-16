/* global document, Event, getComputedStyle */
import { createRoot } from 'react-dom/client';
import Inspector from '../../src/Inspector/Inspector';
import styles from '../../src/Inspector/ParticleSystem/ParticleSystem.module.scss';
import { store } from '../../src/State/store';
import { fixture } from './fixture.mjs';

export async function verifyParticles({ clips, check, settle, type, finish }) {
  const previous = store.project;
  store.project = { clips, getAllItemsOfType: () => [] };
  const server = fixture([1, 6].map(sceneObjectId => ({ sceneObjectId, type: 'ParticleSystem', props: {} })));
  const container = document.body.appendChild(document.createElement('div'));
  const view = createRoot(container);
  const particles = node => node.sceneObject.components.ParticleSystem;
  const placements = scene => scene.root.children.map(node => node.children[0]);
  const panel = () => container.querySelector('.' + styles.particle);
  const find = selector => panel().querySelector(selector);
  const labels = name => [...panel().querySelectorAll('label')].filter(el => el.textContent === name + ':');
  const control = name => labels(name).at(-1).nextElementSibling;
  const header = name => labels(name).find(el => el.querySelector('input[type=checkbox]'));
  const aria = name => find('[aria-label="' + name + '"]');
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
    await click(control('Loop'));
    await click(header('Collision').querySelector('input'));
    await click(header('Collision').parentElement);
    await edit(aria('Bounce'), '0.4');
    await click(header('Shape').parentElement);
    await edit(aria('Angle'), '33');
    await choose('Shape', 'Sphere');
    check(!aria('Angle'), 'Cone controls visible for sphere');
    await edit(aria('Radius'), '4');

    await distribution('Lifetime', 'Random between two constants');
    const bounds = () => control('Lifetime').querySelectorAll('input');
    await edit(bounds()[1], '8', '81');
    await distribution('Lifetime', 'Curve');
    await history('undo');
    check(bounds()[0].value === '5' && bounds()[1].value === '81', 'Lifetime range lost on undo');
    await click(control('Start Size').querySelector('input[type=checkbox]'));
    await edit(control('Start Size').querySelector('[aria-label="Y"]'), '7');
    await click(control('Start Size').querySelector('input[type=checkbox]'));
    await history('undo');
    check(control('Start Size').querySelector('[aria-label="Y"]').value === '7', 'Separate axis lost');
    await distribution('Start Color', 'Random between two gradients');
    await history('undo');
    check(root.startColor.style === 'Constant', 'Color mode undo');
    await history('redo');

    await click(header('Emissions').parentElement);
    await edit(control('Rate over time'), '6', '62');
    await click(aria('Add burst'));
    const before = server.writes.length;
    type(aria('Probability'), '2');
    await finish(aria('Probability'));
    await save();
    check(aria('Probability').value === '1' && server.writes.length === before, 'Invalid burst saved');
    await edit(aria('Cycles'), '3');
    await edit(aria('Time').parentElement.nextElementSibling.querySelector('input'), '4', '45');
    await click(aria('Delete selected burst'));
    check(!aria('Time'), 'Burst deletion');
    await history('undo');
    check(aria('Cycles').value === '3', 'Burst undo lost schedule');
    const velocity = () => header('Velocity over lifetime').querySelector('input');
    await click(velocity());
    await click(header('Velocity over lifetime').parentElement);
    await edit(control('Speed Modifier').querySelector('input'), '9');
    await click(velocity());
    await click(header('Renderer').parentElement);
    await choose('Render Mode', 'Mesh');
    check(control('Mesh').textContent === 'not assigned', 'Mesh selector missing');
    await choose('Render Alignment', 'World');

    const saved = particles((await server.load()).root);
    check(saved.duration.get() === 12 && !saved.loop.get() && saved.collision.enabled.get()
      && saved.collision.bounce.get() === 0.4, 'Common and collision fields did not reload');
    check(saved.shape.type.get() === 'Sphere' && saved.shape.sphere.radius.get() === 4
      && saved.shape.cone.angle.get() === 33, 'Shape switch lost parameters');
    check(saved.lifetime.valueType === 'Random' && saved.lifetime.value[1] === 81
      && saved.startSize.separateAxes && saved.startSize.values[1].value[0] === 7
      && saved.startColor.style === 'RandomGradient', 'Distribution reload');
    const [burst] = saved.emissions.bursts.get();
    check(saved.emissions.rate.get() === 62 && burst.cycles === 3 && burst.count.value[0] === 45,
      'Emission or atomic burst reload');
    check(!saved.lifetimeVelocity.enabled.get() && saved.lifetimeVelocity.speedModifier.value[0] === 9,
      'Disabling Velocity over lifetime lost speed');
    check(saved.renderer.mode.get() === 'Mesh' && saved.renderer.renderAlignment.get() === 'World',
      'Renderer reload');

    const [first, second] = placements(scene);
    await select(first);
    // These placement controls currently autosave on change. Blur also ends a grouped edit after migration.
    const duration = control('Duration');
    type(duration, '17');
    duration.blur();
    await save();
    await distribution('Lifetime', 'Random between two constants');
    check(blue('Duration') && blue('Lifetime'), 'Missing local particle overrides');
    await click(header('Emissions').parentElement);
    await click(header('Emissions').querySelector('input'));
    await edit(control('Rate over time'), '3', '37');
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
  } finally {
    view.unmount();
    container.remove();
    store.project = previous;
  }
}
