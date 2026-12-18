import DrawableComponent from '../../src/Renderer/Drawables/DrawableComponent';
import { meshFields } from '../../src/Inspector/Fields/ComponentFields';
import { check } from '../inspector/input.mjs';

// Hold exactly one real drawable between preparation and publication. Other
// placements can still update while the edited placement waits.
export async function delayReplacement(run) {
  const create = DrawableComponent.create;
  const gate = Promise.withResolvers();
  let held;
  DrawableComponent.create = (...args) => {
    DrawableComponent.create = create;
    held = Promise.all([create(...args), gate.promise]).then(([drawable]) => drawable);
    return held;
  };
  try {
    await run();
    check(held, 'Expected a pending drawable');
  } finally {
    DrawableComponent.create = create;
    gate.resolve();
  }
  return held;
}

export async function verifyEditingView({ panels, front, back, renderer, draw, ready, counts, caster, checkBuffers }) {
  const owner = front.sceneObject.components.Mesh;
  const begin = () => panels.beginPropertyEdit(front, meshFields.width.target(owner, front));
  const shared = front.meshDrawable.drawable;
  const pick = () => panels.root.renderNode.modelHitTest([0.75, 1, 4, 1], [0, 0, -1, 0])?.node;
  const frame = async (wide, stage) => {
    const pixels = await draw(2, wide ? 2 : 1, true);
    check(front.meshWorldBounds.max[0] === (wide ? 1 : 0.5) &&
      pick() === (wide ? front.renderNode : undefined), stage + ' bounds or hit disagreed with visible width');
    check(caster() === front.meshDrawable.drawable && (caster() !== shared) === wide &&
      back.meshDrawable.drawable === shared && back.meshRuntime.geometry.width === 1,
      stage + ' stale shadow caster or changed sibling');
    return pixels;
  };
  const same = (a, b) => a.every((v, i) => v === b[i]);
  renderer.setOutlineMesh(front.renderNode);
  try {
    const original = await frame(false, 'Original');
    const before = counts.builds;
    const queued = begin();
    check(queued.preview(2) && panels.canUndoScene, 'Queued preview unavailable');
    queued.cancel();
    await ready(panels, [front]);
    check(counts.builds === before && !panels.canUndoScene && !owner.geometry.width.override,
      'Queued cancellation built a surface or retained an override');

    const cancelled = await delayReplacement(async () => {
      const edit = begin();
      check(edit.preview(2), 'Width preview rejected');
      await Promise.resolve();
      check(front.meshLoading && same(original, await frame(false, 'Pending')), 'Pending outline changed');
      edit.cancel();
      check(front.meshRuntime.geometry.width === 1 && !panels.canUndoScene, 'Cancellation left a draft');
    });
    await ready(panels, [front]);
    check(!cancelled.geometryLease && same(original, await frame(false, 'Cancelled')),
      'Cancelled replacement published');
    checkBuffers(1, 1, 'Cancelled replacement');

    const preview = begin();
    check(preview.preview(2), 'Published preview rejected');
    await ready(panels, [front]);
    const wide = await frame(true, 'Published');
    renderer.setOutlineMesh(null);
    check(!same(wide, await frame(true, 'Unselected')), 'Wider mesh missing outline');
    renderer.setOutlineMesh(front.renderNode);
    preview.cancel();
    await ready(panels, [front]);
    check(!panels.canUndoScene && same(original, await frame(false, 'Restored')), 'Published cancellation failed');

    const obsolete = await delayReplacement(async () => {
      const edit = begin();
      check(edit.preview(2), 'Commit preview rejected');
      await Promise.resolve();
      check(front.meshLoading && edit.commit(), 'In-flight commit failed');
      await panels.pendingSaves;
      check(panels.sceneUndo.length === 1 && owner.geometry.width.override, 'Commit lost width override');
      await panels.stepSceneHistory('undo');
      check(!owner.geometry.width.override && front.meshRuntime.geometry.width === 1, 'Pending undo failed');
      await panels.stepSceneHistory('redo');
      check(owner.geometry.width.override && front.meshRuntime.geometry.width === 2 && front.meshLoading &&
        same(original, await frame(false, 'Pending redo')), 'Pending redo published too soon');
    });
    await ready(panels, [front]);
    check(!obsolete.geometryLease && same(wide, await frame(true, 'Redo')), 'Stale publication after redo');
    const built = counts.builds;
    await panels.stepSceneHistory('undo');
    await ready(panels, [front]);
    check(!panels.saveErrors.size && counts.builds === built && same(original, await frame(false, 'Undo')),
      'Undo failed to restore the shared mesh');
    checkBuffers(1, 1, 'After width history');
  } finally {
    renderer.setOutlineMesh(null);
  }
}
