import DrawableComponent from '../Renderer/Drawables/DrawableComponent';
import Mesh from '../Renderer/Drawables/Mesh';
import RenderNode from '../Renderer/Drawables/SceneNodes/RenderNode';
import { plane } from '../Renderer/Drawables/Shapes/plane';

export default async function createPreviewPlane() {
  const node = new RenderNode();
  node.addComponent(await DrawableComponent.create(await Mesh.create(plane(1, 1), 1)));
  node.name = 'Plane';
  return node;
}
