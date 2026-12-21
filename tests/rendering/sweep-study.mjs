/* global performance */
import Scene from '../../src/Scene/Types/Scene';
import { meshFields } from '../../src/Inspector/Fields/ComponentFields';
import { check } from '../inspector/input.mjs';

export async function verifySweepStudy({ sweepStage, ready, draw, counts, checkBuffers, resetPeak }) {
  const trials = [];
  for (let run = 0; run < 3; run++) {
    const scene = await Scene.fromDescriptor(sweepStage);
    try {
      const nodes = scene.root.children;
      const [first, ...others] = nodes;
      await ready(scene, nodes);
      scene.renderScene();
      const shared = first.meshDrawable.drawable;
      const owner = first.sceneObject.components.Mesh;
      const original = first.meshRuntime.geometry.outline;
      const outline = original.map((p, i) => i ? p : { ...p, outgoing: { ...p.outgoing, x: -0.075 } });
      const begin = () => scene.beginPropertyEdit(first, meshFields.outline.target(owner, first));
      const verify = async split => {
        await scene.pendingSaves;
        await ready(scene, nodes);
        await draw(100, split ? 2 : 1);
        check(nodes.length === 100 && !scene.saveErrors.size && others.every(n => n.meshDrawable.drawable === shared)
          && (first.meshDrawable.drawable !== shared) === split, 'Sweep placement isolation');
        checkBuffers(split ? 2 : 1, split ? 2 : 1, 'Sweep sharing');
      };
      const start = { ...counts };
      const peak = resetPeak();
      await verify(false);
      check(counts.builds === start.builds && counts.bytes === start.bytes, 'Warm sweep regenerated');
      const cancel = begin();
      check(cancel.preview(outline), 'Sweep preview rejected');
      await verify(true);
      cancel.cancel();
      await verify(false);
      const edit = begin();
      const time = performance.now();
      check(edit.preview(outline), 'Sweep edit rejected');
      await ready(scene, [first]);
      const publishedMs = +(performance.now() - time).toFixed(2);
      check(edit.commit(), 'Sweep commit failed');
      await verify(true);
      check(scene.sceneUndo.length === 1, 'Sweep history grouping');
      for (const direction of ['undo', 'redo', 'undo']) {
        await scene.stepSceneHistory(direction);
        await verify(direction === 'redo');
      }
      const builds = counts.builds - start.builds;
      check(builds === 3 && counts.writes === start.writes, 'Unexpected sweep rebuilds');
      trials.push({ publishedMs, builds, bytes: counts.bytes - start.bytes, peak: { ...peak } });
    } finally {
      scene.dispose();
    }
    checkBuffers(0, 0, 'Sweep scene disposal');
  }
  return trials;
}
