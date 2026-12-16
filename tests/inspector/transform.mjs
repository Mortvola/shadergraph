/* global document, getComputedStyle */
import { fixture } from './fixture.mjs';

export async function verifyTransform({ select, check, settle, field, type, finish }) {
  const server = fixture();
  const scene = await server.load();
  const axis = name => document.querySelector('input[aria-label="' + name + '"]');
  const blue = name => getComputedStyle(field(name)).color === 'rgb(96, 96, 255)';
  const vector = (node, channel) => node.sceneObject.components.Transform[channel].get();
  async function edit(name, ...values) {
    const input = axis(name);
    type(input, ...values);
    await finish(input);
    await scene.pendingSaves;
  }
  async function history(direction) {
    await scene.stepSceneHistory(direction);
    await settle();
  }
  async function menu(label, action) {
    field(label).click();
    await settle();
    const option = [...document.querySelectorAll('div')].find(el => el.textContent === action);
    check(option, 'Missing ' + action + ' for ' + label);
    option.click();
    await scene.pendingSaves;
    await settle();
  }

  await select(scene.root);
  await edit('Translate X', '1', '12');
  await edit('Translate Y', '-3');
  check(server.writes.length === 2, 'Typing must group separately per axis');
  await history('undo');
  check(axis('Translate X').value === '12' && axis('Translate Y').value === '0', 'Undo changed the wrong axis');
  await history('redo');
  check(axis('Translate Y').value === '-3', 'Redo lost Translate Y');
  await edit('Rotate Z', '90');
  check(Math.abs(vector(scene.root, 'rotate')[2] - Math.PI / 2) < 1e-6, 'Expected authored radians');
  await edit('Scale X', '0');
  await edit('Scale Z', '-2');
  const reopened = await server.load();
  check(vector(reopened.root, 'scale').join() === '0,1,-2', 'Reload lost zero or negative scale');
  await select(reopened.root);
  check(Number(axis('Rotate Z').value) === 90, 'Reload did not display degrees');

  const [first, second] = scene.root.children.map(assembly => assembly.children[0]);
  await select(first);
  await edit('Translate X', '4');
  await edit('Translate Z', '6');
  await edit('Scale Y', '-1');
  check(blue('Translate') && blue('Scale') && !blue('Rotate'), 'Expected independent channel labels');
  await menu('Translate', 'Revert Override');
  check(!blue('Translate') && blue('Scale') && vector(first, 'translate').join() === '0,0,0', 'Partial revert');
  await history('undo');
  check(blue('Translate') && vector(first, 'translate').join() === '4,0,6', 'Undo lost vector membership');
  await menu('Translate', 'Apply to Lamp');
  check(!blue('Translate') && blue('Scale') && vector(second, 'translate').join() === '4,0,6'
    && vector(second, 'scale').join() === '1,1,1', 'Apply must propagate just the selected vector');
  await history('undo');
  check(blue('Translate') && vector(second, 'translate').join() === '0,0,0', 'Undo Apply lost inheritance');
  await history('redo');

  const prior = server.writes.length;
  type(axis('Rotate Y'), '180');
  await select(second);
  check(axis('Rotate Y').value === '0' && document.activeElement !== axis('Rotate Y'),
    'Selection retained the previous placement’s focused input');
  check(server.writes.length === prior + 1, 'Changing selection did not finish the original edit');
  await scene.pendingSaves;
  check(vector(first, 'rotate')[1] === Math.PI && vector(second, 'rotate')[1] === 0, 'Selection redirected an edit');
}
