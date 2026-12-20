/* global window, document, Event, KeyboardEvent, PointerEvent */
/* global getComputedStyle */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import Inspector from '../../src/Inspector/Inspector';
import AnimationDock from '../../src/AnimationEditor/AnimationDock';
import ClipLibrary from '../../src/AnimationEditor/ClipLibrary';
import Playback from '../../src/Animation/Playback';
import { bind, createClip, evaluate, insertKey, targetKey } from '../../src/Animation/Clip';
import { verifyTransform } from './transform.mjs';
import { verifyFocusedUndo } from './focused-undo.jsx';
import { verifyParticleGestures } from './particle-gestures.mjs';
import { verifyParticles } from './particles.jsx';
import { verifyComponents } from './components.jsx';
import { verifyBindings } from './bindings.jsx';
import { store } from '../../src/State/store';
import { fixture } from './fixture.mjs';
import { check, settle, type, finish } from './input.mjs';

window.verifyInspector = async () => {
  const clips = new ClipLibrary();
  const descriptor = insertKey(insertKey(createClip(30), 'x', 0, 2), 'x', 2, 10);
  clips.register({ id: 1, projectId: 1, revision: 0, descriptor }, 'Slide');
  const project = { clips };
  const server = fixture();
  const scene = await server.load();
  check(scene.root, scene.treeError);
  const view = createRoot(document.body.appendChild(document.createElement('div')));
  async function select(node, playback) {
    view.render(<AnimationDock project={project} node={node} playback={playback} open viewport={null}>
      <Inspector selectedNode={node} />
    </AnimationDock>);
    await settle();
  }
  const field = name => [...document.querySelectorAll('label')].find(el => el.textContent === name + ':');
  const label = () => {
    const element = field('Linear');
    check(element?.control, 'Missing associated Linear label and input');
    return element;
  };
  const overridden = () => getComputedStyle(label()).color === 'rgb(96, 96, 255)';
  const linear = node => node.sceneObject.components.Light.linear;
  async function history(direction) {
    await scene.stepSceneHistory(direction);
    await settle();
  }
  async function menu(action) {
    label().click();
    await settle();
    const items = [...document.querySelectorAll('div')].filter(el => !el.childElementCount);
    const option = name => items.find(el => el.textContent === name);
    check(option('Apply to Lamp') && option('Revert Override'), 'Missing override actions');
    option(action).click();
    await scene.pendingSaves;
    await settle();
    check(!scene.sceneHistoryPending, 'History still locked after ' + action);
  }

  await select(scene.root);
  check(!overridden() && !scene.canUndoScene, 'Unexpected initial state');
  type(label().control, '2', '23');
  await finish(label().control);
  await scene.pendingSaves;
  check(server.writes.length === 1 && linear(scene.root) === 23, 'Expected one grouped Light save');
  await history('undo');
  check(!scene.canUndoScene && label().control.value === '1', 'One undo must restore the starting value');
  await history('redo');
  check(label().control.value === '23', 'Redo did not restore the typed value');

  const typeSelect = field('Type').control;
  typeSelect.value = 'directional';
  typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  check(!field('Linear') && field('Cast Shadows').control.checked, 'Expected directional shadow controls');
  field('Cast Shadows').control.click();
  await settle();
  check(!scene.root.sceneObject.components.Light.castShadows, 'Checkbox did not change directional shadows');
  await history('undo');
  check(field('Cast Shadows').control.checked && !field('Linear'), 'Checkbox must have its own undo step');
  await history('undo');
  check(label().control.value === '23' && !field('Cast Shadows').control.checked,
    'Undo Type must restore point controls and their independent shadow flag');

  const [first, second] = scene.root.children.map(assembly => assembly.children[0]);
  await select(first);
  const start = server.writes.length;
  type(label().control, '4');
  await settle();
  check(overridden() && document.activeElement === label().control && linear(first) === 4
    && linear(second) === 1 && server.writes.length === start, 'Light preview feedback and isolation');
  await finish(label().control, 'Escape');
  await scene.pendingSaves;
  check(linear(first) === 1 && label().control.value === '1' && !overridden()
    && server.writes.length === start, 'Escape must restore inheritance without saving');
  type(label().control, '5', '56');
  await finish(label().control);
  await scene.pendingSaves;
  check(overridden() && linear(first) === 56 && linear(second) === 1 && server.writes.length === start + 1,
    'Expected one blue, placement-local override');
  await menu('Revert Override');
  check(!overridden() && label().control.value === '1', 'Revert must restore inheritance');
  await history('undo');
  check(overridden() && label().control.value === '56', 'Undo Revert must restore the override');
  await menu('Apply to Lamp');
  check(!overridden() && linear(second) === 56, 'Apply must propagate to the sibling');
  await history('undo');
  check(overridden() && linear(second) === 1, 'Undo Apply must restore the sibling and local flag');
  await history('redo');
  check(!overridden() && linear(second) === 56, 'Redo Apply must propagate again');
  const reopened = await server.load();
  check(reopened.root.children.every(n => linear(n.children[0]) === 56), 'Applied value lost on reload');
  const playback = new Playback(reopened.root, clips);
  await select(reopened.root, playback);
  const sceneWrites = server.writes.length;
  await verifyAnimation(reopened, playback, clips.find(1), server.writes);
  const clipWrites = server.writes.length - sceneWrites;
  await verifyReferenceRepair(reopened, clips.find(1), server.writes);
  const lightScene = await server.load();
  await select(lightScene.root);
  await verifyLight(lightScene, server.writes, field);
  await verifyTransform({ select, check, settle, field, type, finish });
  view.unmount();
  await verifyComponents({ clips, check, settle, field, type, finish });
  await verifyParticles({ clips, check, settle, type, finish });
  await verifyFocusedUndo({ clips, check, settle, type, finish });
  return { sceneWrites, clipWrites, focusedUndo: 'passed',
    particles: 'passed', light: 'passed', components: 'passed', transform: 'passed',
    bindings: await verifyBindings(), particleSnapshotsPerDrag: await verifyParticleGestures(check) };
};

async function verifyLight(scene, writes, field) {
  const light = scene.root.sceneObject.components.Light;
  const initial = writes.length;
  const preset = [...document.querySelectorAll('button')].find(el => el.textContent === 'Presets');
  preset.click();
  await settle();
  const option = [...document.querySelectorAll('div')].find(el => !el.childElementCount && el.textContent === '100');
  check(option, 'Missing preset menu');
  option.click();
  await settle();
  await scene.pendingSaves;
  check(writes.length === initial + 1 && writes.at(-1).endsWith('/properties')
    && light.constant === 1 && light.linear === 0.045 && light.quadratic === 0.0075, 'Preset must save one batch');
  let undo;
  flushSync(() => { undo = scene.stepSceneHistory('undo'); });
  const swatch = field('Color').nextElementSibling;
  check(field('Linear').control.readOnly && field('Type').control.disabled && field('Cast Shadows').control.disabled
    && preset.disabled && swatch.getAttribute('aria-disabled') === 'true', 'History must lock every Light control');
  swatch.click();
  await undo;
  await settle();
  check(![...document.querySelectorAll('option')].some(el => el.textContent === 'RGB 0-255'), 'Locked picker opened');
  check(!scene.canUndoScene && light.linear === 23 && light.quadratic === 0.032, 'Preset undo was not atomic');

  const mode = field('Lighting Mode').control;
  mode.value = 'Physical';
  mode.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  check(!field('Linear') && field('Luminous Flux (lm)').control.value === '800'
    && field('Source Radius (m)') && !field('Illuminance (lx)') && !field('Temperature (K)'), 'Point units');
  field('Use Temperature').control.click();
  await settle();
  check(field('Temperature (K)').control.value === '6500', 'Temperature control missing');
  await scene.pendingSaves;
  await scene.stepSceneHistory('undo');
  await scene.stepSceneHistory('undo');
  await settle();
  check(field('Linear').control.value === '23' && !field('Luminous Flux (lm)'), 'Legacy restoration');

  store.mainView = { hasPointShadowSlot: () => false, hasSpotShadowSlot: () => false };
  field('Cast Shadows').control.click();
  await settle();
  check(field('Shadow Distance') && document.body.textContent.includes('Waiting for a point shadow slot'),
    'Missing point shadow controls');
  const kind = field('Type').control;
  check([...kind.options].map(o => o.text).join(',') === 'Point,Directional,Spot', 'Unexpected Light options');
  kind.value = 'spot';
  kind.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  check(!field('Linear') && !field('Shadow Distance') && field('Range') && !field('Cast Shadows').control.checked,
    'Point fields or flags carried into Spot');
  field('Cast Shadows').control.click();
  await settle();
  check(document.body.textContent.includes('Waiting for a spot shadow slot'), 'Missing spot shadow warning');
  await scene.pendingSaves;
  const beforeAngles = writes.length;
  const inner = field('Inner Angle (°)').control;
  const outer = field('Outer Angle (°)').control;
  type(inner, '75');
  await finish(inner);
  type(outer, '12');
  await finish(outer);
  await scene.pendingSaves;
  check(inner.value === '30' && outer.value === '60' && writes.length === beforeAngles,
    'Invalid cone angles must reset without saving');
  type(inner, '45');
  await finish(inner);
  await scene.pendingSaves;
  check(light.spotInnerAngle === 45 && writes.length === beforeAngles + 1, 'Valid inner angle was rejected');

  const beforeColor = writes.length;
  field('Color').nextElementSibling.click();
  await settle();
  const popup = document.activeElement;
  const slider = popup.querySelector('label > div');
  check(slider, 'Color popup did not open and receive focus');
  const pointer = (name, fraction) => {
    const rect = slider.getBoundingClientRect();
    slider.dispatchEvent(new PointerEvent(name, {
      pointerId: 1, pointerType: 'mouse', bubbles: true, clientX: rect.left + rect.width * fraction,
    }));
  };
  pointer('pointerdown', 0.1);
  pointer('pointermove', 0.4);
  await settle();
  check(Math.abs(light.color[0] - 0.4) < 0.01 && writes.length === beforeColor, 'Color preview isolation');
  pointer('pointercancel', 0.4);
  await settle();
  check(light.color[0] === 1 && writes.length === beforeColor, 'Canceled color drag changed storage');
  pointer('pointerdown', 0.2);
  pointer('pointermove', 0.3);
  pointer('pointerup', 0.5);
  await settle();
  await scene.pendingSaves;
  check(Math.abs(light.color[0] - 0.5) < 0.01 && writes.length === beforeColor + 1, 'Expected one color gesture');
  for (const shiftKey of [false, true]) {
    popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey, bubbles: true }));
    await scene.pendingSaves;
    await settle();
    check(Math.abs(light.color[0] - (shiftKey ? 0.5 : 1)) < 0.01, 'Color history shortcut failed');
  }
  popup.parentElement.click();
  await settle();
}

async function verifyAnimation(scene, playback, doc, writes) {
  const start = writes.length;
  const input = () => document.querySelector('input[aria-label="Translate X"]');
  async function click(name) {
    const button = [...document.querySelectorAll('button')].find(el =>
      el.getAttribute('aria-label') === name || el.textContent.trim() === name);
    check(button && !button.disabled, 'Missing or disabled button ' + name);
    button.click();
    await settle();
  }
  const rotation = () => document.querySelector('input[aria-label="Rotate Z"]');
  const scale = () => document.querySelector('input[aria-label="Scale Y"]');
  const enabled = () => document.querySelector('input[aria-label="Enabled"]');
  playback.seek(0);
  await settle();
  check(rotation().readOnly && scale().readOnly, 'Playback allowed vector edits');
  check(enabled().disabled, 'Activation must be read-only during scene playback');
  check(input().readOnly && input().value === '2', 'Paused playback must show the first key read-only');
  // No seek, frame evaluation or authored edit should be needed for a live write.
  const live = scene.root.transformRuntime;
  live.setPosition(91, 7, 0);
  live.setRotation(0, 0, Math.PI / 2);
  live.setScale(1, 3, 1);
  scene.root.lightRuntime.linear = 8;
  await settle();
  const y = document.querySelector('input[aria-label="Translate Y"]');
  const linear = document.querySelector('input[aria-label="Preview linear"]');
  check(input().value === '2' && y.value === '7' && rotation().value === '90' && scale().value === '3'
    && linear?.value === '8' && writes.length === start, 'Paused Inspector lost live values or key precedence');
  playback.seek(2);
  await settle();
  check(input().readOnly && input().value === '10', 'Inspector did not follow the paused seek');
  await click('Preview on selected object');
  check(playback.solo && !input().readOnly && input().value === '2', 'Pinned preview must own the Inspector');
  check(!enabled().disabled && enabled().checked, 'Preview must allow activation edits');
  enabled().click();
  await settle();
  check(!enabled().checked && scene.root.sceneObject.components.Transform.enabled.get(),
    'Preview changed authored activation');
  await click('Next frame');
  check(playback.solo.time > 0 && Number(input().value) > 2, 'Inspector did not follow clip scrubbing');
  await click('Stop');
  check(!playback.solo && input().readOnly && input().value === '10', 'Unpin must restore paused playback');
  playback.stop();
  await settle();
  check(!input().readOnly && input().value === '0', 'Stop must restore authored values');

  const original = doc.clip;
  await click('Record');
  type(input(), '37');
  await finish(input());
  check(input().value === '37', 'Recording must show the staged value');
  await click('Discard take');
  check(doc.clip === original && !doc.canUndo && writes.length === start, 'Discard modified history or storage');
  await click('Record');
  type(input(), '41');
  await finish(input());
  type(rotation(), '90');
  await finish(rotation());
  type(scale(), '-2');
  await finish(scale());
  await click('Finish recording');
  await doc.flush();
  check(doc.canUndo && !doc.dirty && doc.clip.tracks[0].channels.x.some(key => key.value === 41),
    'Finished take did not commit the Inspector edit');
  const recorded = name => doc.clip.tracks.find(t => t.target.property === name);
  check(recorded('rotate')?.channels.z.some(k => Math.abs(k.value - Math.PI / 2) < 1e-6)
    && recorded('scale')?.channels.y.some(k => k.value === -2), 'Recording lost rotation units or signed scale');
  check(writes.length === start + 1 && writes[start] === '/api/animation-clips/1', 'Expected one clip write');
  await click('First frame');
  type(input(), '15');
  await finish(input());
  await doc.flush();
  check(evaluate(doc.clip, 0).x === 15 && !doc.dirty, 'Editing a keyed frame must update the clip');
  check(writes.length === start + 2, 'Expected one additional write for the keyed edit');
  type(rotation(), '45');
  await finish(rotation());
  await click('Key preview rotation XYZ at frame 0');
  await doc.flush();
  check(Math.abs(recorded('rotate').channels.z[0].value - Math.PI / 4) < 1e-6 && rotation().value === '45',
    'Rotation key must convert between degrees and radians exactly once');
  await click('Stop');
  await scene.pendingSaves;
  check(input().value === '0' && !scene.canUndoScene && !scene.canRedoScene
    && rotation().value === '0' && scale().value === '1'
    && writes.slice(start).every(url => url === '/api/animation-clips/1'),
    'Preview or recording contaminated the scene');
}

async function verifyReferenceRepair(scene, doc, writes) {
  const missing = bind({ instancePath: [99], nodeId: 6 }, 'linear');
  const incompatible = bind({ instancePath: [2], nodeId: 4 }, 'linear');
  const valid = bind({ instancePath: [3, 5], nodeId: 6 }, 'linear');
  doc.change(insertKey(insertKey(createClip(), 'x', 0, 8, missing), 'x', 0, 2, incompatible));
  await doc.flush();
  await settle();
  const start = writes.length;
  const tracks = () => document.querySelector('select[aria-label="Animation track"]');
  const label = target => [...tracks().options].find(option => option.value === targetKey(target))?.text;
  check(label(missing)?.includes('Missing object') && label(incompatible)?.includes('Incompatible target'),
    'Missing objects and incompatible properties need distinct diagnostics');
  tracks().value = targetKey(missing);
  tracks().dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  const repair = document.querySelector('select[aria-label="Rebind track"]');
  repair.value = targetKey(valid);
  repair.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  await doc.flush();
  check(writes.length === start + 1 && !scene.canUndoScene && evaluate(doc.clip, 0, valid).x === 8,
    'Rebind must preserve the curve and write only the clip');
  const parent = scene.root.children.find(node => node.actualNodeId === 3);
  parent.transformRuntime.enabled = false;
  await settle();
  check(label(valid)?.includes('Inactive'), 'Ancestor activation was ignored');
  parent.transformRuntime.enabled = true;
  await settle();
  check(!label(valid)?.includes('Inactive') && writes.length === start + 1, 'Recovery wrote an edit');
  doc.history(false);
  await doc.flush();
  await settle();
  check(label(missing)?.includes('Missing object'), 'Undo must restore the unresolved track');
}
