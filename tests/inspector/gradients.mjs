/* global document, PointerEvent, KeyboardEvent, MouseEvent */
import { prepareColor } from '../../src/Renderer/ParticleSystem/Samplers';

export async function verifyGradients({
  scene, server, first, second, control, blue, check, settle, click, history, menu, edit, type, finish,
  select, distribution, settings, save,
}) {
  const props = node => node.sceneObject.components.ParticleSystem;
  const local = props(first).startColor;
  const find = name => document.querySelector('[aria-label="' + name + '"]');
  const picker = () => find('Color picker');
  const popup = () => find('Gradient editor');
  const near = (a, b) => Math.abs(a - b) < 0.01;
  const key = async (element, key) => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await save();
  };
  const add = async (row, fraction) => {
    const track = find(row + ' keys');
    const rect = track.getBoundingClientRect();
    track.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rect.left + rect.width * fraction }));
    await save();
  };
  function pointer(element, name, fraction, track = element) {
    const rect = track.getBoundingClientRect();
    element.setPointerCapture = () => {};
    element.dispatchEvent(new PointerEvent(name, {
      pointerId: 1, pointerType: 'mouse', bubbles: true, clientX: rect.left + rect.width * fraction,
    }));
  }

  await click(find('Start Color 1'));
  const slider = picker().querySelector('label > div');
  const before = server.writes.length;
  for (const cancel of ['pointercancel', 'lostpointercapture', 'Escape']) {
    pointer(slider, 'pointerdown', 0.1);
    pointer(slider, 'pointermove', 0.4);
    await settle();
    check(blue('Start Color') && !local.override && near(local.color[0][0], 0.4)
      && scene.undoSceneLabel.includes('Start Color'), 'Color preview feedback');
    if (cancel === 'Escape') await key(slider, cancel);
    else pointer(slider, cancel, 0.4);
    await settle();
    check(local.color[0][0] === 1 && !blue('Start Color') && server.writes.length === before, cancel);
  }
  pointer(slider, 'pointerdown', 0.1);
  pointer(slider, 'pointermove', 0.4);
  pointer(slider, 'pointerup', 0.5);
  await save();
  check(local.override && near(local.color[0][0], 0.5) && server.writes.length === before + 1, 'Color drag');
  await history('undo');
  check(!blue('Start Color') && local.color[0][0] === 1, 'Undo color drag');
  await history('redo');
  type(find('Alpha'), '0.3');
  await finish(find('Alpha'), 'Escape');
  check(local.color[0][3] === 1, 'Alpha cancellation');
  await edit(find('Alpha'), '0.6');
  await key(picker(), 'Escape');
  await distribution('Start Color', 'Random between two colors');
  await click(find('Start Color 2'));
  await edit(find('Intensity'), '1');
  await key(picker(), 'Escape');
  check(local.color[1][0] === 2 && near(local.color[0][0], 0.5), 'Independent HDR color');
  await distribution('Start Color', 'Random between two gradients');
  await click(control('Start Color').querySelector('[aria-label="Gradients"]'));
  const row = 'Gradient 2 color';
  const opacity = 'Gradient 1 alpha';
  const gradient = () => local.gradients[1];
  check(popup() && find(row + ' keys') && find(opacity + ' keys'), 'Missing paired gradients');
  await add(row, 0.3);
  const color = () => gradient().colorKeys[1];
  check(gradient().colorKeys.length === 3 && local.gradients[0].colorKeys.length === 2, 'Add color key');
  await click(find('Key color'));
  await edit(find('Intensity'), '2');
  await key(picker(), 'Escape');
  check(popup() && color().value.join() === '4,4,4', 'HDR key must store RGB only');
  const handle = find(row + ' key 2');
  const track = find(row + ' keys');
  const initial = color().position;
  const writes = server.writes.length;
  for (const cancel of ['pointercancel', 'lostpointercapture', 'Escape']) {
    pointer(handle, 'pointerdown', initial, track);
    pointer(handle, 'pointermove', 0.7, track);
    await settle();
    check(near(color().position, 0.7), 'Color key preview');
    if (cancel === 'Escape') await key(handle, cancel);
    else pointer(handle, cancel, 0.7, track);
    await settle();
    check(color().position === initial && server.writes.length === writes, 'Key cancel ' + cancel);
  }
  pointer(handle, 'pointerdown', initial, track);
  pointer(handle, 'pointermove', 0.4, track);
  pointer(handle, 'pointermove', 0.6, track);
  pointer(handle, 'pointerup', 0.6, track);
  await save();
  check(near(color().position, 0.6) && server.writes.length === writes + 1, 'Key drag grouping');
  await history('undo');
  check(color().position === initial, 'Key drag undo');
  await history('redo');
  await add(row, 0.8);
  await edit(find('Key position'), '0.2');
  check(near(color().position, 0.2) && near(gradient().colorKeys[2].position, 0.6), 'Crossed keys out of order');
  await key(popup(), 'Delete');
  check(gradient().colorKeys.length === 3 && color().value[0] === 4, 'Deleted wrong key after crossing');
  await add(opacity, 0.5);
  const alpha = () => local.gradients[0].alphaKeys[1];
  await edit(find('Key alpha'), '6', '64');
  type(find('Key alpha'), '256');
  await finish(find('Key alpha'));
  check(alpha().value === 64 / 255, 'Invalid alpha saved');
  await edit(find('Key position'), '0.6');
  await key(popup(), 'Backspace');
  check(local.gradients[0].alphaKeys.length === 2, 'Delete alpha key');
  await history('undo');
  check(alpha().value === 64 / 255 && alpha().position === 0.6, 'Restore alpha key');
  await key(popup(), 'Escape');
  const saved = props((await server.load()).root.children[0].children[0]).startColor.toDescriptor(false);
  const out = [];
  prepareColor(saved)(0.6, () => 0.5, out);
  check(near(out[0], 2.5) && near(out[3], (1 + 64 / 255) / 2) && saved.color[1][0] === 2
    && saved.color[0][3] === 0.6 && props(second).startColor.style === 'Constant', 'HDR/alpha sampling after reload');
  await menu('Start Color', 'Apply to Lamp');
  check(!blue('Start Color') && props(second).startColor.gradients[1].colorKeys[1].value[0] === 4, 'Color apply');
  await history('undo');
  await menu('Start Color', 'Revert Override');
  check(!blue('Start Color') && local.style === 'Constant' && local.color[1][0] === 1, 'Color revert');

  await click(settings('Color over lifetime'));
  await click(control('Color').querySelector('[aria-label="Gradient"]'));
  check(!find('Gradient 2 color keys'), 'Single gradient displayed two tracks');
  const lifetime = props(first).lifetimeColor.color;
  const alphaHandle = find('Gradient 1 alpha key 2');
  const beforeAlpha = server.writes.length;
  pointer(alphaHandle, 'pointerdown', 0.5, alphaHandle.parentElement);
  pointer(alphaHandle, 'pointermove', 0.7, alphaHandle.parentElement);
  await settle();
  check(blue('Color') && !lifetime.override && near(lifetime.gradients[0].alphaKeys[1].position, 0.7)
    && server.writes.length === beforeAlpha, 'Inherited alpha preview');
  pointer(alphaHandle, 'pointerup', 0.7, alphaHandle.parentElement);
  await save();
  check(lifetime.override && server.writes.length === beforeAlpha + 1, 'Alpha drag commit');
  await history('undo');
  check(!blue('Color') && lifetime.gradients[0].alphaKeys[1].position === 0.5, 'Alpha drag undo');
  await add('Gradient 1 color', 0.5);
  const prior = server.writes.length;
  const stop = find('Gradient 1 color key 2');
  pointer(stop, 'pointerdown', 0.5, stop.parentElement);
  pointer(stop, 'pointermove', 0.2, stop.parentElement);
  await select(second);
  check(!popup() && near(lifetime.gradients[0].colorKeys[1].position, 0.5)
    && server.writes.length === prior, 'Selection change saved unfinished gradient');
  await select(first);
}
