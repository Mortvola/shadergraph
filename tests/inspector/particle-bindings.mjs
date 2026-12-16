import { bindInspectorField } from '../../src/Inspector/Fields/Binding';
import { particleFields } from '../../src/Inspector/Fields/ParticleFields';
import Http from '../../src/Http/src';
import { fixture } from './fixture.mjs';

export async function verifyParticleBindings(check) {
  const server = fixture([1, 6].map(sceneObjectId => ({
    sceneObjectId, type: 'ParticleSystem', props: { lifetime: { value: [4, 7] } },
  })));
  const scene = await server.load();
  const props = node => node.sceneObject.components.ParticleSystem;
  const bind = (name, node = scene.root) => bindInspectorField(node, particleFields[name], props(node));
  const placements = scene => scene.root.children.map(assembly => assembly.children[0]);
  const [first, second] = placements(scene);

  // The first placement edit must roll back to the inherited descriptor,
  // including the original override flag, even after several silent mutations.
  const lifetime = bind('lifetime', first);
  const curve = () => props(first).lifetime.curve[1];
  const move = y => {
    const live = curve();
    live.updatePoint(0, { ...live.points[0], y }, lifetime.override, false);
    check(lifetime.previewApplied() && curve() === live, 'Applied curve preview rebuilt the editor');
  };
  check(!lifetime.previewApplied() && lifetime.begin(), 'Applied preview requires an active edit');
  const original = curve();
  check(lifetime.previewApplied(), 'Unchanged preview rejected');
  lifetime.commit();
  check(curve() === original && !lifetime.override && !server.writes.length, 'No-op created an override');
  lifetime.begin();
  move(2);
  move(3);
  check(lifetime.pendingOverride && !lifetime.override && !server.writes.length, 'Applied preview feedback');
  lifetime.cancel();
  check(!lifetime.pendingOverride && curve().points[0].y === 1 && !lifetime.override
    && !scene.canUndoScene, 'Curve cancel');

  async function rejectCommit(field, afterCommit) {
    const put = Http.put;
    Http.put = async () => { throw new Error('Rejected particle override'); };
    try {
      field.commit();
      afterCommit?.();
      await scene.pendingSaves;
      check(scene.saveErrors.get('component-property-edit')?.includes('Rejected particle override'),
        'Expected rejected placement save');
    } finally {
      Http.put = put;
    }
  }
  lifetime.begin();
  move(4);
  await rejectCommit(lifetime);
  check(!lifetime.pendingOverride && curve().points[0].y === 1 && lifetime.value.value[0] === 4 && !lifetime.override
    && !scene.canUndoScene, 'Failed first override lost its inherited snapshot');
  lifetime.begin();
  move(4);
  await rejectCommit(lifetime, () => {
    lifetime.begin();
    move(8);
  });
  check(!lifetime.override && lifetime.pendingOverride && curve().points[0].y === 8,
    'Failed write displaced a newer preview');
  lifetime.cancel();
  check(!lifetime.override && curve().points[0].y === 1, 'Cancelled back to a rejected override');
  lifetime.begin();
  move(5);
  move(6);
  const active = curve();
  lifetime.commit();
  await scene.pendingSaves;
  check(lifetime.override && curve() === active && server.writes.length === 1
    && props(second).lifetime.curve[1].points[0].y === 1, 'Curve commit replaced the curve or leaked');
  lifetime.begin();
  move(7);
  await rejectCommit(lifetime);
  check(lifetime.override && curve().points[0].y === 6, 'Failed edit lost the existing local override');
  await scene.stepSceneHistory('undo');
  check(!lifetime.override && curve().points[0].y === 1 && !scene.canUndoScene, 'Expected one curve edit');
  await scene.stepSceneHistory('redo');
  check(lifetime.override && curve().points[0].y === 6, 'Curve redo');

  // Reject a different field while the curve editor owns a newer preview.
  const rate = bind('rate', first);
  rate.begin();
  rate.preview(17);
  await rejectCommit(rate, () => {
    lifetime.begin();
    move(9);
  });
  check(!rate.override && rate.value === 2 && first.particleRuntime.emissionRate === 2
    && lifetime.override && curve().points[0].y === 9, 'Rate rollback displaced the curve draft');
  lifetime.commit();
  await scene.pendingSaves;
  const [saved, sibling] = placements(await server.load()).map(props);
  check(!saved.emissions.rate.override && saved.lifetime.curve[1].points[0].y === 9
    && sibling.lifetime.curve[1].points[0].y === 1, 'Failed rate leaked into the next placement save');
  await scene.stepSceneHistory('undo');
  check(curve().points[0].y === 6 && !rate.override, 'Undo restored a rejected field');

  const color = bind('color');
  const tint = props(scene.root).lifetimeColor.color;
  const alpha = value => tint.editWithoutAutosave(() => tint.gradients[1].alphaChange(0, value));
  const before = server.writes.length;
  color.begin();
  alpha(64);
  check(color.previewApplied(), 'Gradient preview');
  alpha(300);
  check(!color.previewApplied() && color.value.gradients[1].alphaKeys[0].value === 64 / 255,
    'Invalid preview did not restore the last valid gradient');
  color.dispose();
  check(color.value.gradients[1].alphaKeys[0].value === 1 && server.writes.length === before,
    'Disposed gradient preview saved a change');

  const size = bind('startSize');
  const axes = size.value;
  axes.separateAxes = true;
  axes.values[1].value[0] = 3;
  size.set(axes, 'typing');
  axes.values[1].value[0] = 32;
  size.set(axes, 'typing');
  axes.values[1].value[0] = 99;
  size.finish();
  await scene.pendingSaves;
  check(server.writes.length === before + 1 && size.value.values[1].value[0] === 32,
    'Axis edit was aliased or saved more than once');
  await scene.stepSceneHistory('undo');
  check(!size.value.separateAxes && size.value.values[1].value[0] === 1, 'Axis undo');
  await scene.stepSceneHistory('redo');

  const bursts = bind('bursts', first);
  bursts.set([{ time: 1, cycles: 2, probability: 1, interval: 1, count: { value: [2, 3] } }]);
  await scene.pendingSaves;
  const row = props(first).emissions.bursts.get()[0];
  bursts.begin();
  const count = row.count.curve[0];
  count.updatePoint(0, { ...count.points[0], y: 9 }, false, false);
  check(bursts.previewApplied(), 'Burst count preview');
  bursts.commit();
  await scene.pendingSaves;
  check(props(first).emissions.bursts.get()[0] === row, 'Applied burst edit lost row identity');
  const reopened = await server.load();
  const [local, other] = placements(reopened).map(props);
  check(props(reopened.root).startSize.values[1].value[0] === 32 && local.emissions.bursts.override
    && local.emissions.bursts.get()[0].count.curve[0].points[0].y === 9
    && !other.emissions.bursts.get().length && local.lifetime.curve[1].points[0].y === 6,
    'Reload lost an atomic descriptor or changed a sibling');
  await scene.stepSceneHistory('undo');
  check(bursts.value[0].count.curve[0].points[0].y === 1 && bursts.value[0].cycles === 2,
    'Atomic count undo lost the schedule');
}
