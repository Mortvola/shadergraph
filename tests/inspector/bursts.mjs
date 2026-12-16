/* global document, getComputedStyle */
import { flushSync } from 'react-dom';
import { curveControls } from './curves.mjs';

export async function verifyBursts({
  scene, server, first, second, blue, check, settle, click, history, menu, edit, type, finish,
  select, settings, save, aria,
}) {
  const toggle = settings('Emissions');
  if (toggle.getAttribute('aria-expanded') === 'false') await click(toggle);
  const bursts = node => node.sceneObject.components.ParticleSystem.emissions.bursts;
  const list = bursts(first);
  const rows = () => list.get();
  const row = index => aria('Bursts').querySelectorAll('tbody tr')[index];
  const input = (index, label) => row(index).querySelector('[aria-label="' + label + '"]');
  const add = () => aria('Add burst');
  const remove = () => aria('Delete selected burst');
  const original = rows()[1];
  const before = server.writes.length;
  const time = input(1, 'Time');
  type(time, '1');
  await settle();
  type(time, '12');
  await settle();
  check(document.activeElement === time && rows()[1] === original && original.time === 12
    && rows()[0].time === 0 && bursts(second).get()[1].time === 0, 'Time preview lost focus or edited another row');
  check(blue('Bursts') && !list.override && scene.undoSceneLabel.includes('Bursts')
    && row(1).getAttribute('aria-selected') === 'true'
    && getComputedStyle(row(1).cells[0]).backgroundColor !== getComputedStyle(row(0).cells[0]).backgroundColor,
    'Missing pending burst override or selection highlight');
  await finish(time, 'Escape');
  check(time.value === '0' && !blue('Bursts') && rows()[1] === original, 'Burst Escape lost identity');
  for (const [name, invalid] of [['Time', '-1'], ['Cycles', '1.5'], ['Interval', '0'], ['Probability', '2']]) {
    const field = input(1, name);
    const start = field.value;
    type(field, '0.5', invalid);
    await finish(field);
    await save();
    check(field.value === start && !blue('Bursts') && server.writes.length === before, 'Invalid burst ' + name);
  }

  const { graph, range, escape, pointer, down, release } = curveControls({ scene, check, settle });
  const y = burst => burst.count.curve[1].points[0].y;
  await click(input(1, 'Curves'));
  await click([...document.querySelectorAll('button')].find(el => el.textContent === 'Curve 2'));
  down();
  pointer('pointermove', 0, 0.4);
  await settle();
  check(blue('Bursts') && !list.override && y(original) < 0.5 && y(rows()[0]) === 1, 'Count curve preview');
  pointer('pointercancel');
  await settle();
  check(!blue('Bursts') && y(original) === 1 && server.writes.length === before, 'Count curve cancel');
  down();
  pointer('pointermove', 0, 0.6);
  pointer('pointermove', 0, 0.25);
  await release();
  check(graph() && rows()[1] === original && list.override && Math.abs(y(original) - 0.25) < 0.01
    && server.writes.length === before + 1, 'Count drag must commit one list edit');
  await edit(range('end'), '3', '36');
  escape();
  await settle();
  await edit(input(1, 'Cycles'), '0');
  await edit(input(1, 'Probability'), '0.5');
  const saved = bursts((await server.load()).root.children[0].children[0]).get();
  check(saved.length === 2 && saved[1].cycles === 0 && saved[1].probability === 0.5
    && saved[1].count.curveRange[1] === 36 && Math.abs(y(saved[1]) - 0.25) < 0.01, 'Burst reload');

  await menu('Bursts', 'Apply to Lamp');
  check(!blue('Bursts') && bursts(second).get()[1].count.curveRange[1] === 36
    && bursts(second).get()[1].cycles === 0, 'Apply entire burst list');
  await history('undo');
  check(blue('Bursts') && bursts(second).get()[1].cycles === 1, 'Burst apply undo');
  await menu('Bursts', 'Revert Override');
  check(!blue('Bursts') && y(rows()[1]) === 1 && rows()[1].cycles === 1, 'Burst revert');

  const survivor = rows()[1];
  input(0, 'Time').focus();
  await settle();
  await click(remove());
  check(rows().length === 1 && rows()[0] === survivor && remove().disabled, 'Deleted wrong identical row');
  input(0, 'Time').focus();
  await settle();
  await click(remove());
  check(!rows().length && blue('Bursts') && bursts(second).get().length === 2, 'Empty list lost its override');
  const empty = bursts((await server.load()).root.children[0].children[0]);
  check(empty.override && !empty.get().length, 'Empty burst list inherited on reload');
  await history('undo');
  check(rows().length === 1 && y(rows()[0]) === 1, 'Undo last row deletion');
  await click(add());
  check(row(1).getAttribute('aria-selected') === 'true' && !remove().disabled, 'New burst not selected');
  const count = input(1, 'Constant');
  type(count, '3');
  await settle();
  check(document.activeElement === count && rows()[1].count.value[0] === 3, 'Count focus');
  type(count, '32');
  count.blur();
  await save();
  let undo;
  flushSync(() => { undo = scene.stepSceneHistory('undo'); });
  check(add().disabled && remove().disabled && count.readOnly && input(0, 'Curves').disabled
    && input(0, 'Probability').readOnly, 'History did not lock burst controls');
  await undo;
  await save();
  check(rows()[1].count.value[0] === 1, 'Undo numeric count');
  await history('redo');
  check(rows()[1].count.value[0] === 32, 'Redo numeric count');
  await click(row(1).querySelector('button.dropdown-toggle'));
  await click([...row(1).querySelectorAll('.dropdown-item')]
    .find(el => el.textContent === 'Random between two constants'));
  await edit(input(1, 'Second bound'), '4', '48');
  check(rows()[1].count.value.join() === '32,48' && y(rows()[0]) === 1, 'Random bounds affected another row');
  const writes = server.writes.length;
  type(input(1, 'Interval'), '2');
  await select(second);
  check(rows()[1].interval === 1 && server.writes.length === writes, 'Switch saved a burst preview');
  await select(first);
}
