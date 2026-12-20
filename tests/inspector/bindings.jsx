/* global document, requestAnimationFrame */
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { observer } from 'mobx-react-lite';
import { getObserverTree } from 'mobx';
import { lightFields } from '../../src/Inspector/Fields/LightFields';
import { bindInspectorField, useInspectorField } from '../../src/Inspector/Fields/Binding';
import { inspectorField } from '../../src/Inspector/Fields/Metadata';
import { lightTarget } from '../../src/Properties/Editing';
import { lightProperties } from '../../src/Properties/Components';
import { verifyParticleBindings } from './particle-bindings.mjs';
import { fixture } from './fixture.mjs';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export async function verifyBindings() {
  const server = fixture();
  const scene = await server.load();
  const node = scene.root;
  const light = node.sceneObject.components.Light;
  const bind = (spec, owner = light) => bindInspectorField(node, spec, owner);
  check(lightFields.lightType.control === 'select' && lightFields.castShadows.control === 'checkbox'
    && lightFields.color.control === 'color' && lightFields.linear.control === 'number', 'Control inference');
  check(lightFields.spotRange.definition.codec === lightProperties.fields.spotRange.codec
    && lightFields.linear.definition.animation === lightProperties.fields.linear.animation, 'Schema metadata drift');
  const range = bind(lightFields.spotRange);
  check(!range.visible && range.readOnly && !range.begin(), 'Hidden control accepted a preview');
  const custom = bind(inspectorField('Light', 'linear', {
    label: 'Custom', control: 'custom', enabled: props => props.pointCastShadows,
  }, lightTarget));
  custom.set(45);
  check(custom.readOnly && custom.value === 1, 'Disabled custom field accepted an edit');
  const type = bind(lightFields.lightType);
  check(type.begin() && type.preview('spot') && range.visible && !range.readOnly, 'Visibility did not follow preview');
  type.cancel();
  check(!range.visible && type.value === 'point', 'Cancel did not restore visibility');

  const mode = bind(lightFields.lightingMode);
  const flux = bind(lightFields.luminousFlux);
  const lux = bind(lightFields.illuminance);
  const radius = bind(lightFields.sourceRadius);
  check(!flux.visible && !lux.visible && !radius.visible, 'Legacy shows physical controls');
  check(mode.begin() && mode.preview('Physical') && flux.visible && radius.visible && !lux.visible
    && !bind(lightFields.linear).visible,
    'Point photometry inactive');
  mode.cancel();
  check(!flux.visible && light.runtime.lightingMode === 'Legacy', 'Mode preview leaked');

  const color = bind(lightFields.color);
  const original = [...color.value];
  const rgba = [0.25, 0.5, 0.75, 1];
  check(color.begin() && color.preview(rgba), 'Color preview rejected');
  rgba[0] = 1;
  check(color.value[0] === 0.25 && !color.preview([0, 0]), 'Atomic codec or copy failed');
  color.cancel();
  check(color.value.every((v, i) => v === original[i]) && !scene.canUndoScene && !server.writes.length,
    'Canceled previews changed history or storage');

  const linear = bind(lightFields.linear);
  const duplicate = bind(lightFields.linear);
  linear.set(2, 'gesture');
  duplicate.dispose();
  linear.set(3, 'gesture');
  check(linear.value === 3 && !server.writes.length, 'Gesture was not grouped');
  linear.finish();
  await scene.pendingSaves;
  check(server.writes.length === 1 && scene.canUndoScene, 'Gesture did not commit once');
  await scene.stepSceneHistory('undo');
  check(linear.value === 1 && !scene.canUndoScene, 'Gesture did not undo in one step');
  type.set('spot');
  await scene.pendingSaves;
  const angle = bind(lightFields.spotInnerAngle);
  check(angle.begin() && !angle.preview(90) && angle.preview(45), 'Lost cross-field validation');
  angle.cancel();
  await scene.stepSceneHistory('undo');

  const [lamp, sibling] = node.children.map(assembly => assembly.children[0]);
  const local = bindInspectorField(lamp, lightFields.linear, lamp.sceneObject.components.Light);
  const other = bindInspectorField(sibling, lightFields.linear, sibling.sceneObject.components.Light);
  check(local.begin() && !local.preview(NaN) && local.preview(7), 'Preview validation');
  check(local.pendingOverride && !local.actions().length && !other.pendingOverride, 'Preview exposed override actions');
  linear.dispose();
  check(local.value === 7 && !local.override && other.value === 1, 'Unrelated cleanup disturbed the preview');
  local.commit();
  check(local.pendingOverride && !local.override, 'Light feedback disappeared during save');
  await scene.pendingSaves;
  check(local.override && !other.override && other.value === 1, 'Local override membership');
  check(!local.pendingOverride, 'Saved field still pending');
  const actions = local.actions();
  const revert = actions.find(item => item.label === 'Revert Override');
  check(revert && actions.some(item => item.label === 'Apply to Lamp'), 'Missing nested prefab actions');
  revert.action();
  check(local.readOnly && !local.begin(), 'Editing was not locked during Revert');
  await scene.pendingSaves;
  check(!local.override && local.value === 1 && !local.actions().length, 'Revert did not restore inheritance');
  check(local.begin() && local.preview(8), 'Direct undo preview');
  await scene.stepSceneHistory('undo');
  local.commit();
  check(local.value === 1 && !local.override && scene.canRedoScene, 'Direct Undo skipped the active edit');
  await scene.stepSceneHistory('redo');
  check(local.value === 8 && local.override, 'Direct Redo lost the preview');
  await scene.stepSceneHistory('undo');
  const before = server.writes.length;
  check(local.begin() && local.preview(9) && local.pendingOverride, 'Missing pending feedback');
  scene.finishPropertyEdits();
  check(!local.pendingOverride && local.value === 1, 'Scene cancellation retained feedback');
  revert.action();
  check(bind(lightFields.linear, lamp.sceneObject.components.Light).readOnly, 'Stale owner accepted');

  // A mounted consumer observes reads itself. Switching selection or unmounting
  // must cancel the old preview and must leave no active reactions behind.
  const container = document.body.appendChild(document.createElement('div'));
  const view = createRoot(container);
  const observers = () => getObserverTree(lamp.sceneObject.components.Light, 'linear').observers?.length ?? 0;
  const initial = observers();
  let active;
  const Probe = observer(({ selected }) => {
    active = useInspectorField(selected, lightFields.linear, selected.sceneObject.components.Light);
    return <output>{active.value}</output>;
  });
  flushSync(() => view.render(<Probe selected={lamp} />));
  check(observers() === initial + 1, 'Expected just the mounted observer');
  check(active.begin() && active.preview(12), 'Mounted preview rejected');
  await new Promise(resolve => requestAnimationFrame(resolve));
  check(container.textContent === '12', 'Mounted field did not observe the preview');
  flushSync(() => view.render(<Probe selected={sibling} />));
  check(observers() === initial, 'Old selection retained an observer');
  check(local.value === 1 && container.textContent === '1', 'Selection change retained preview');
  check(active.begin() && active.preview(13), 'Second preview rejected');
  view.unmount();
  check(active.readOnly && !active.begin(), 'Unmounted control accepted an edit');
  container.remove();
  await scene.pendingSaves;
  check(other.value === 1 && server.writes.length === before, 'Unmount or stale action saved changes');
  await verifyParticleBindings(check);
  return 'passed';
}
