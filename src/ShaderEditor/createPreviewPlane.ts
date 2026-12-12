import DrawableComponent from '../Renderer/Drawables/DrawableComponent';
import Mesh from '../Renderer/Drawables/Mesh';
import RenderNode from '../Renderer/Drawables/SceneNodes/RenderNode';
import { plane } from '../Renderer/Drawables/Shapes/plane';

// Renderers populate and submit the shared mesh’s instance data synchronously.
let planeMesh: Promise<Mesh> | undefined;

export default async function createPreviewPlane() {
  planeMesh ??= Mesh.create(plane(1, 1), 1).catch((reason: unknown) => {
    planeMesh = undefined;
    throw reason;
  });
  const node = new RenderNode();
  node.addComponent(await DrawableComponent.create(await planeMesh));
  node.name = 'Plane';
  return node;
}
