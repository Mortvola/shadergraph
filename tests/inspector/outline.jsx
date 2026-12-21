/* global window, document, KeyboardEvent */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import OutlineEditor from '../../src/Inspector/OutlineEditor';
import { defaultOutlineDefinition } from '../../src/Renderer/Drawables/Shapes/OutlineDefinition';
import { check, settle, type, finish } from './input.mjs';

export function mountOutline(element, changed = () => {}) {
  const root = createRoot(element);
  let history = [defaultOutlineDefinition], index = 0, selection = 0, locked = false;
  let live = null;
  function render() {
    root.render(<OutlineEditor definition={history[index]} selectionKey={selection} readOnly={locked}
      onPreview={value => { live = value; }}
      onCommit={outline => {
        history.splice(index + 1, Infinity, { ...history[index], outline });
        index++;
        render();
      }} />);
    changed(index, history.length);
  }
  flushSync(render);
  return {
    get outline() { return history[index].outline; },
    get preview() { return live; },
    get count() { return index; },
    undo() { if (index) { index--; render(); } },
    redo() { if (index < history.length - 1) { index++; render(); } },
    reset() { index = 0; history = [defaultOutlineDefinition]; selection++; render(); },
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
