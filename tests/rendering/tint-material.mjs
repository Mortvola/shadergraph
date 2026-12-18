/* global window */
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';

export function installTintMaterial() {
  const exposed = window.structuredClone(litDescriptor);
  exposed.properties = [{ propertyId: 'tint', name: 'Tint', dataType: 'color', value: [1, 1, 1, 1] }];
  const stage = exposed.graphDescriptor.fragment;
  stage.nodes.push({ id: 2, type: 'property', name: 'Tint' });
  stage.edges.push([{ id: 2, port: 'Tint' }, { id: 1, port: 'rgb' }]);
  shaderManager.shaders.set(2, { id: 2, descriptor: exposed });
  const item = new MaterialItem(materialManager, { id: 2, name: 'Live', shaderId: 2, properties: [] });
  item.syncShader(exposed);
  materialManager.materialItems.set(2, item);
  return { exposed, item };
}
