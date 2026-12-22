import type SceneNode from '../../Scene/Types/SceneNode';
import { descendants, referenceKey } from '../../Scene/SceneObjectReference';
import type Light from '../Drawables/Light';
import type Material from '../Materials/Material';
import { selectedLight, snapshot, type Contributor, type Finish, type Source } from './Snapshot';
import type { Vec } from './TriangleTree';

type Selection = {
  lights: readonly Light[];
  receive(node: SceneNode): boolean;
  include?(node: SceneNode): boolean;
  // Resolve a scene-linear approximation explicitly for custom shader graphs.
  finish(material: Material, node: SceneNode): Finish;
  environment?: Vec;
};

// Call after transforms and mesh preparation settle. No scene handles are
// needed by the solver after this returns.
export function captureIndirect(root: SceneNode, selection: Selection) {
  const objects: Contributor[] = [], lights: Source[] = [];
  const selected = new Set(selection.lights);
  for (const { node, address } of descendants(root, false)) {
    const render = node.renderNode;
    if (!render.active || !render.isStatic) continue;
    const key = referenceKey(address);
    for (const light of selected) if (light.renderNode === render) {
      const source = selectedLight(key, light);
      if (source) lights.push(source);
    }
    if (selection.include && !selection.include(node)) continue;
    if (node.meshLoading) throw new Error('Mesh preparation pending');
    const component = node.meshDrawable;
    if (!component?.enabled || component.emitter) continue;
    const geometry = component.drawable.resource?.data;
    const material = component.authoredMaterial;
    if (!geometry || material.decal || material.pipeline.settings.transparent) continue;
    const edge = node.probeSurface?.edgeDrawable;
    objects.push({ key, geometry, transform: render.transform, fixed: true, receive: selection.receive(node),
      material: selection.finish(material, node), edge: edge && selection.finish(edge.authoredMaterial, node) });
  }
  return snapshot(objects, lights, selection.environment);
}
