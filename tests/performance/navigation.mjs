/* global window */
import { navigation } from './scaling.mjs';
import { check, verifyAuthoring } from './scene.mjs';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';

let current;
const samples = [];

// Exercise object lifetime separately so even the weak handles stay out of heap deltas.
function watch(scene) {
  const root = scene.root;
  let leaf = root;
  while (leaf.children.length) leaf = leaf.children[0];
  const targets = { scene, root, leaf, renderNode: leaf.renderNode, runtime: leaf.transformRuntime,
    object: leaf.sceneObject, property: leaf.sceneObject.components.Transform.translate };
  samples.push(Object.entries(targets).map(([name, value]) => [name, new WeakRef(value)]));
}

window.navigationMemory = {
  async setup(size, cached, track = false) {
    samples.length = 0;
    current = await navigation(size, cached, track ? watch : undefined);
  },
  async run(count) {
    for (let i = 0; i < count; i++) {
      await current.step();
      current.verify();
    }
    verifyAuthoring();
  },
  dispose() {
    current.dispose();
    current = undefined;
    check(!materialManager.placements.size, 'Unreleased material subscription');
    verifyAuthoring();
  },
  verifyLifetime(cached, cycles) {
    check(samples.length === (cached ? 2 : 1 + 4 * cycles), 'Incomplete navigation samples');
    for (const [index, sample] of samples.entries()) {
      for (const [name, ref] of sample) {
        const expected = !!current && (cached || name === 'scene' || index === samples.length - 1);
        check((ref.deref() !== undefined) === expected,
          `Tree ${index} ${name} unexpectedly ${expected ? 'collected' : 'retained'}`);
      }
    }
  },
};
