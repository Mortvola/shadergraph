/* global window, document, KeyboardEvent */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import OutlineEditor from '../../src/Inspector/OutlineEditor';
import table from '../rendering/table-outline.json';
import { sampleOutline } from '../../src/Renderer/Drawables/Shapes/sampleOutline';
import {
  decodeOutlineDefinition, defaultOutlineDefinition,
} from '../../src/Renderer/Drawables/Shapes/OutlineDefinition';
import { check, settle, type, finish } from './input.mjs';

const fixtures = { square: defaultOutlineDefinition, table: decodeOutlineDefinition(table) };

export function mountOutline(element, changed = () => {}, fixture = 'square') {
  const root = createRoot(element);
  let history = [fixtures[fixture]], index = 0, selection = 0, locked = false;
  let live = null;
  function commit(definition) {
    history.splice(index + 1, Infinity, definition);
    index++;
    render();
  }
  function render() {
    root.render(<OutlineEditor definition={history[index]} selectionKey={selection} readOnly={locked}
      onPreview={value => { live = value; }}
      onCommit={outline => commit({ ...history[index], outline })} />);
    changed(index, history.length, history[index]);
  }
  flushSync(render);
  return {
    get definition() { return history[index]; },
    get outline() { return history[index].outline; },
    get preview() { return live; },
    get count() { return index; },
    undo() { if (index) { index--; render(); } },
    redo() { if (index < history.length - 1) { index++; render(); } },
    reset(name = fixture) {
      fixture = name;
      index = 0;
      history = [fixtures[fixture]];
      selection++;
      render();
    },
    resize(width) {
      if (width !== history[index].width) commit({ ...history[index], width });
    },
    replace() { selection++; render(); },
    readOnly(value) { locked = value; render(); },
    dispose() { root.unmount(); },
  };
}

window.verifyOutline = async () => {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.width = '320px';
  const editor = window.outline = mountOutline(host);
  const field = label => host.querySelector('input[aria-label="' + label + '"]');
  const button = label => [...host.querySelectorAll('button')].find(b => (b.ariaLabel || b.textContent) === label);
  const click = async label => { button(label).click(); await settle(); };
  const escape = () => host.querySelector('svg').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  await click('Previous knot');
  await click('Curve');
  check(editor.outline[3].outgoing && editor.outline[0].incoming, 'Missing closure handles');
  type(field('Outgoing X'), '-0.25');
  await settle();
  check(editor.preview[3].outgoing.x === -0.25 && editor.count === 1, 'Numeric edit did not preview');
  await finish(field('Outgoing X'));
  check(!editor.preview && editor.count === 2, 'Numeric entry did not commit once');
  const curve = editor.outline;
  await click('Split');
  check(editor.outline.length === 5 && editor.outline[4].incoming && editor.outline[4].outgoing, 'Split lost handles');
  await click('Straighten');
  check(!editor.outline[4].outgoing && !editor.outline[0].incoming && editor.outline[4].incoming,
    'Straightening changed the neighboring segment');
  await click('Delete');
  check(editor.outline.length === 4 && !editor.outline[3].outgoing, 'Delete left an unpaired handle');
  editor.undo();
  editor.undo();
  editor.undo();
  await settle();
  check(editor.outline === curve, 'Undo did not restore the curve');
  editor.reset();
  await settle();
  type(field('Position X'), '-0.25');
  await finish(field('Position X'), 'Escape');
  check(!editor.preview && !editor.count && field('Position X').value === '-0.5', 'Escape retained a numeric draft');
  type(field('Position X'), '-0.25', '-');
  await settle();
  check(!editor.preview && host.querySelector('[role=alert]'), 'Incomplete number retained a valid prefix');
  await finish(field('Position X'));
  check(!editor.count && field('Position X').value === '-0.5', 'Invalid entry committed');
  type(field('Position X'), '0.5');
  await settle();
  check(!editor.preview && host.querySelector('[role=alert]'), 'Collapsed edge accepted');
  await finish(field('Position X'), 'Escape');
  await click('Delete');
  check(button('Delete').disabled && editor.outline.length === 3, 'Minimum knot count');
  editor.reset();
  await settle();
  await click('Add');
  escape();
  await settle();
  check(!editor.count && button('Add'), 'Could not cancel insertion');
  type(field('Position X'), '-0.35');
  await settle();
  editor.readOnly(true);
  await settle();
  check(!editor.preview && !editor.count && button('Curve').disabled && field('Position X').readOnly,
    'Read-only transition retained an edit');
  editor.readOnly(false);
  await settle();
};

// Compare the rendered polygon to the sampler in local metres, including
// every point of a draft. The table keeps its outer limits during these edits.
window.checkTableSample = () => {
  const editor = window.outline;
  const definition = { ...editor.definition, outline: editor.preview ?? editor.outline };
  const sample = sampleOutline(definition);
  const polygon = document.querySelector('polygon');
  const box = polygon.getBBox();
  const scale = box.height / definition.depth;
  check(polygon.points.length === sample.points.length, 'Wrong segment count');
  sample.points.forEach(({ x, z }, i) => {
    const point = polygon.points.getItem(i);
    check(Math.abs((point.x - box.x) / scale - definition.width / 2 - x) < 1e-6
      && Math.abs((box.y - point.y) / scale + definition.depth / 2 - z) < 1e-6, 'Stale sample at ' + i);
  });
  check(document.body.textContent.includes(sample.perimeter.toFixed(3) + ' m'), 'Stale table perimeter');
  return polygon.getAttribute('points');
};

window.verifyTable = async () => {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.width = '320px';
  const editor = window.outline = mountOutline(host, undefined, 'table');
  const field = name => host.querySelector('input[aria-label="' + name + '"]');
  await settle();
  const baseline = window.checkTableSample();
  check(Number(field('Position X').value) === 0.3556, 'Expected half the measured width');
  editor.resize(0.762);
  await settle();
  const wide = window.checkTableSample();
  check(wide !== baseline && Number(field('Position X').value) === 0.381, 'Width change missed the editor');
  type(field('Outgoing X'), '-0.06');
  await settle();
  const edited = window.checkTableSample();
  check(edited !== wide && editor.count === 1 && Math.abs(editor.preview[0].outgoing.x * 0.762 + 0.06) < 1e-9,
    'Handle draft used the wrong scale');
  await finish(field('Outgoing X'));
  check(editor.count === 2 && !editor.preview && window.checkTableSample() === edited, 'Commit changed the draft');
  type(field('Position X'), '-0.381');
  await settle();
  check(!editor.preview && host.querySelector('[role=alert]') && window.checkTableSample() === edited,
    'Collapsed table accepted');
  await finish(field('Position X'), 'Escape');
  check(editor.count === 2, 'Invalid edit added history');
  for (const [action, expected] of [['undo', wide], ['undo', baseline], ['redo', wide], ['redo', edited]]) {
    editor[action]();
    await settle();
    check(window.checkTableSample() === expected, action + ' did not restore sampled table');
  }
  editor.reset();
  await settle();
  check(window.checkTableSample() === baseline, 'Reset did not restore table');
};
