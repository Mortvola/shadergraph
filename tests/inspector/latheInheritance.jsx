/* global document, performance */
import Inspector from '../../src/Inspector/Inspector';
import Scene from '../../src/Scene/Types/Scene';
import { check, finish, settle, type } from './input.mjs';

const capConflict = /Nested lathes.*overlaps a cap/;
const profile = node => node.meshRuntime.geometry.profile;
const drawable = node => node.meshDrawable.drawable;
const point = (row, name) => document.querySelector('input[aria-label="' + name + ' ' + row + '"]');
const legs = scene => scene.root.children.map(node => node.children[0] ?? node);

async function ready(scene, nodes) {
  await scene.pendingSaves;
  await settle();
  const deadline = performance.now() + 10000;
  while (nodes.some(node => !node.meshDrawable || node.meshLoading)) {
    check(!scene.meshErrors.size && performance.now() < deadline, 'Lathe binding failed');
    await settle();
  }
  check(!scene.treeError && !scene.meshErrors.size, scene.treeError || 'Lathe rendering failed');
}

async function reload(descriptor, verify) {
  const copy = await Scene.fromDescriptor(descriptor);
  try {
    verify(legs(copy));
  } finally {
    copy.dispose();
  }
}

export async function verifyLatheInheritance({ frame, room, view, click, label, blue, menu }) {
  const inspect = async node => {
    view.render(node ? <Inspector selectedNode={node} /> : null);
    await settle();
  };
  // Two instances of the same frame and a direct instance of its leg distinguish
  // a transfer to the frame from an Apply to the underlying leg.
  const scene = await Scene.fromDescriptor(room);
  try {
    const nodes = legs(scene);
    const [first, sibling, direct] = nodes;
    const saved = async () => {
      await ready(scene, nodes);
      check(!scene.saveErrors.size, [...scene.saveErrors.values()].join());
    };
    const history = async direction => {
      await scene.stepSceneHistory(direction);
      await saved();
    };
    const override = async action => {
      await menu(action, 'Profile', scene);
      await saved();
    };
    await inspect(first);
    await saved();
    const shared = drawable(sibling);
    check(nodes.every(node => drawable(node) === shared), 'Nested legs did not share the original mesh');
    const precision = 0.456789123456789;
    const radius = point(3, 'Radius');
    type(radius, '0.45', String(precision));
    await ready(scene, nodes);
    check(blue('Profile') && scene.canUndoScene && !scene.sceneUndo.length && !blue('Shape')
      && drawable(first) !== shared && drawable(sibling) === shared && profile(first)[2].radius === precision,
    'Nested live profile preview lost isolation or override feedback');
    type(radius, '-1');
    await settle();
    await reload(room, copies => check(copies.every(node => profile(node)[2].radius === 0.4),
      'An invalid nested draft persisted a valid prefix'));
    await finish(radius, 'Escape');
    await saved();
    check(!blue('Profile') && !scene.canUndoScene && drawable(first) === shared, 'Nested cancellation lost sharing');

    type(radius, '0.45', String(precision));
    await finish(radius);
    await saved();
    point(2, 'Sharp').click();
    await saved();
    label('Cast Shadows').control.click();
    await saved();
    const changed = node => profile(node)[2].radius === precision && !profile(node)[1].sharp
      && profile(node)[1].height === 1 && profile(node)[2].height === 1 && profile(node)[2].sharp;
    const original = node => profile(node)[2].radius === 0.4 && profile(node)[1].sharp;
    const local = () => check(blue('Profile') && blue('Cast Shadows') && changed(first)
      && original(sibling) && original(direct) && drawable(sibling) === drawable(direct)
      && drawable(first) !== drawable(sibling), 'Expected an isolated nested Profile override');
    local();
    check(scene.sceneUndo.length === 3, 'Nested edits split or merged history');
    await reload(room, ([a, b, c]) => check(changed(a) && original(b) && original(c)
      && !a.meshRuntime.castShadows && b.meshRuntime.castShadows, 'Nested sparse profile reload'));
    await override('Revert Override');
    check(!blue('Profile') && blue('Cast Shadows') && original(first) && drawable(first) === shared,
      'Profile Revert lost an independent override or rebuilt the mesh');
    await history('undo');
    local();
    await history('redo');
    check(drawable(first) === shared && !blue('Profile'), 'Revert redo failed');
    await history('undo');

    for (const [action, base] of [['Apply as override in Lathe frame', false], ['Apply to Lathe leg', true]]) {
      await override(action);
      const applied = ([a, b, c]) => check(changed(a) && changed(b) && (base ? changed(c) : original(c))
        && !a.meshRuntime.castShadows && b.meshRuntime.castShadows && c.meshRuntime.castShadows,
      action + ' propagated the wrong fields or placements');
      const live = () => {
        applied(nodes);
        check(!blue('Profile') && blue('Cast Shadows') && drawable(first) === drawable(sibling)
          && (drawable(first) === drawable(direct)) === base, action + ' lost sharing or override membership');
      };
      live();
      await reload(room, applied);
      await history('undo');
      local();
      await history('redo');
      live();
      await history('undo');
      local();
    }
    await override('Revert Override');
    await menu('Revert Override', 'Cast Shadows', scene);
  } finally {
    await inspect(null);
    scene.dispose();
  }

  // A valid open-bottom frame edit can still conflict with a closed cap
  // in a saved descendant. Exercise the real server rejection and retry.
  const prefab = await Scene.fromDescriptor(frame);
  try {
    const leg = prefab.root.children[0];
    await inspect(leg);
    label('Bottom Cap').control.click();
    await ready(prefab, [leg]);
    check(!prefab.saveErrors.size && !leg.meshRuntime.geometry.capBottom, 'Frame cap did not open');
    const nested = await Scene.fromDescriptor(room);
    try {
      const [closed, open] = legs(nested);
      await inspect(closed);
      label('Bottom Cap').control.click();
      await ready(nested, [closed, open]);
      check(!nested.saveErrors.size && closed.meshRuntime.geometry.capBottom && !open.meshRuntime.geometry.capBottom,
        'Nested cap conflict fixture failed');

      await inspect(open);
      const radius = point(1, 'Radius');
      const height = point(2, 'Height');
      type(radius, '0.5');
      await finish(radius);
      await ready(nested, [closed, open]);
      type(height, '0');
      await finish(height);
      await ready(nested, [closed, open]);
      check(!nested.saveErrors.size && blue('Profile'), 'Failed to create the local open step');
      const count = nested.sceneUndo.length;
      const stepMesh = drawable(open);
      const transfer = 'Apply as override in Lathe frame';
      await menu(transfer, 'Profile', nested, capConflict);
      check(nested.sceneUndo.length === count && blue('Profile') && drawable(open) === stepMesh
        && profile(closed)[1].height === 1 && profile(open)[1].height === 0, 'Failed Apply changed the scene');
      await reload(room, ([a, b]) => check(profile(a)[1].height === 1 && profile(b)[1].height === 0,
        'Failed Apply changed stored overrides'));
      type(height, '0.5');
      await finish(height);
      await ready(nested, [closed, open]);
      await menu(transfer, 'Profile', nested);
      check(!blue('Profile') && profile(closed)[1].height === 0.5 && closed.meshRuntime.geometry.capBottom,
        'Corrected Apply did not reach the closed instance');
      await nested.stepSceneHistory('undo');
      await ready(nested, [closed, open]);
      check(blue('Profile') && profile(closed)[1].height === 1, 'Corrected Apply undo failed');
      await menu('Revert Override', 'Profile', nested);
    } finally {
      await inspect(null);
      nested.dispose();
    }
    await inspect(leg);
    const count = prefab.sceneUndo.length;
    const height = point(2, 'Height');
    type(height, '0');
    await finish(height);
    type(point(1, 'Radius'), '0.5');
    await finish(point(1, 'Radius'));
    await ready(prefab, [leg]);
    check(drawable(leg).mesh.bounds.max[0] === 0.5 && blue('Profile')
      && profile(leg)[1].height === 0 && profile(leg)[0].radius === 0.5,
      'Valid frame correction did not preview');
    await click('Done');
    await ready(prefab, [leg]);
    check(capConflict.test(prefab.saveErrors.get('component-property-edit')) && prefab.sceneUndo.length === count
      && Math.abs(drawable(leg).mesh.bounds.max[0] - 0.4) < 1e-6
      && point(1, 'Radius').closest('tr').ariaSelected === 'true'
      && !blue('Profile') && blue('Bottom Cap') && height.value === '1' && point(1, 'Radius').value === '0.2'
      && profile(leg)[1].height === 1 && profile(leg)[0].radius === 0.2, 'Rejected frame save left a partial edit');
    await reload(room, ([a, b]) => check(profile(a)[1].height === 1 && profile(b)[1].height === 1
      && a.meshRuntime.geometry.capBottom && !b.meshRuntime.geometry.capBottom, 'Rejected edit reached storage'));
    type(point(1, 'Radius'), '0.5');
    await finish(point(1, 'Radius'));
    await ready(prefab, [leg]);
    check(!prefab.saveErrors.size && blue('Profile') && prefab.sceneUndo.length === count + 1,
      'Valid retry failed to clear the error');
    type(height, '0');
    await finish(height);
    await ready(prefab, [leg]);
    check(capConflict.test(prefab.saveErrors.get('component-property-edit')) && prefab.sceneUndo.length === count + 1
      && blue('Profile') && height.value === '1' && profile(leg)[0].radius === 0.5 && profile(leg)[1].height === 1,
    'Rejected update lost the confirmed profile override');
    type(height, '0.5');
    await finish(height);
    await ready(prefab, [leg]);
    check(!prefab.saveErrors.size && prefab.sceneUndo.length === count + 2, 'Frame correction failed to save');
    await reload(room, ([a, b, c]) => check([a, b].every(node => profile(node)[1].height === 0.5
      && profile(node)[0].radius === 0.5) && profile(c)[1].height === 1, 'Frame retry propagated incorrectly'));
  } finally {
    await inspect(null);
    prefab.dispose();
  }
}
