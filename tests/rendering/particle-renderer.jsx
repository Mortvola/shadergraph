/* global requestAnimationFrame, document, DataTransfer, DragEvent, Event */
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import PSRenderer from '../../src/Inspector/ParticleSystem/PSRenderer';
import MaterialProjectItem from '../../src/Project/Types/MaterialProjectItem';
import ModelProjectItem from '../../src/Project/Types/ModelProjectItem';
import { ProjectItemType } from '../../src/Project/Types/types';
import Mesh from '../../src/Renderer/Drawables/Mesh';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import { modelManager } from '../../src/Renderer/Models/ModelManager';
import { store } from '../../src/State/store';
import { fixture } from '../inspector/fixture.mjs';

// Use the same GPU mesh and material as the batch checks. Start with a loaded
// model that has no drawable, then restore the mesh without changing its ID.
export async function verifyRendererRetry(renderer, model, check) {
  const mesh = new ModelProjectItem(110, 'Box', ProjectItemType.Model, null, 10);
  const material = new MaterialProjectItem(102, 'Live', null, 2);
  store.project = { getAllItemsOfType: type => [mesh, material].filter(item => item.type === type) };
  const server = fixture([{ sceneObjectId: 1, type: 'ParticleSystem', props: {
    emissions: { rate: 0, bursts: [{ time: 0, count: { value: [1, 1] }, cycles: 1, probability: 1 }] },
    renderer: { mode: 'Mesh', enabled: true },
  } }]);
  const scene = await server.load();
  const node = scene.root;
  const owner = node.sceneObject.components.ParticleSystem;
  const container = document.body.appendChild(document.createElement('div'));
  const view = createRoot(container);
  const find = label => container.querySelector('[aria-label="' + label + '"]');
  try {
    flushSync(() => view.render(<PSRenderer node={node} owner={owner} />));
    modelManager.modelMap.set(10, new RenderNode());
    find('Mesh').value = '10';
    find('Mesh').dispatchEvent(new Event('change', { bubbles: true }));
    await scene.pendingSaves;
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('application/project-item', String(material.id));
    store.draggingItem = material;
    find('Material').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    await scene.pendingSaves;
    check(node.particleRuntime.assets.geometry === 10 && node.particleRuntime.assets.materialId === 2,
      'Inspector assignments did not reach the emitter');
    const system = node.particleSystem;
    await system.update(0, 0, renderer.camera);
    await new Promise(resolve => requestAnimationFrame(resolve));
    check(find('Retry Mesh') && owner.renderer.meshLoadError.includes('no usable mesh'), 'Missing model error');
    const writes = server.writes.length;
    modelManager.modelMap.set(10, model);
    flushSync(() => find('Retry Mesh').click());
    await system.present(renderer.camera);
    await scene.pendingSaves;
    const [particle] = system.particles.values();
    check(particle.drawable?.drawable instanceof Mesh && particle.drawable.material
      && particle.drawable.materialRuntime === node.particleRuntime.material && !find('Retry Mesh'),
      'Retry did not attach the mesh and material to the paused particle');
    check(writes === 2 && server.writes.length === writes, 'Retry persisted a renderer edit');
  } finally {
    view.unmount();
    container.remove();
    store.draggingItem = null;
    modelManager.modelMap.set(10, model);
  }
}
