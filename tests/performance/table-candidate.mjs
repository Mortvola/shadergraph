import assert from 'node:assert/strict';
import outline from '../rendering/table-outline.json' with { type: 'json' };
import section from '../rendering/table-section.json' with { type: 'json' };

export function tabletop(height) {
  // Seven smooth rows around the bead and rolled lip keep the assembled
  // top under the R5.0 buffer budget, including the separate inlay.
  return {
    type: 'sweep', ...outline, tolerance: 0.00095,
    section: [0, 1, 2, 4, 6, 7, 9].map(i => ({ ...section[i], sharp: false })),
    height, trimRepeats: 8,
    capScaleU: 1 / outline.width, capScaleV: 1 / outline.depth, capOffsetU: 0.5, capOffsetV: 0.5,
    edgeScaleV: 20,
  };
}

// Work on a disposable API snapshot. Keep the existing inlay, apron, legs,
// book and music, including all their transforms and asset references.
export function tableCandidate(source) {
  const tree = globalThis.structuredClone(source);
  const byId = new Map(tree.nodes.map(n => [n.id, n]));
  const names = new Map(tree.objects.map(o => [o.id, o.name]));
  const name = n => names.get(n.sceneObjectId);
  const table = tree.nodes.find(n => name(n) === 'Coffee table');
  const parts = table.children.map(id => byId.get(id));
  function props(n, type) {
    return tree.components.find(c => c.sceneObjectId === n.sceneObjectId && c.type === type).props;
  }
  const top = parts.find(n => name(n) === 'Inlaid top');
  const rim = parts.find(n => name(n) === 'Bullnose edge');
  const edgeMaterialId = props(rim, 'Mesh').materialId;
  const remove = new Set(['Bullnose edge', 'Bead', 'Shaped corner lip', 'Shaped corner veneer',
    'Polished end lip', 'Polished side lip']);
  const retired = parts.filter(n => remove.has(name(n)));
  assert.equal(retired.length, 14);
  const ids = new Set(retired.map(n => n.id));
  const objects = new Set(retired.map(n => n.sceneObjectId));
  assert(retired.every(n => !n.children.length));
  assert.equal(tree.nodes.filter(n => objects.has(n.sceneObjectId)).length, 14);
  table.children = table.children.filter(id => !ids.has(id));
  tree.nodes = tree.nodes.filter(n => !ids.has(n.id));
  tree.objects = tree.objects.filter(o => !objects.has(o.id));
  tree.components = tree.components.filter(c => !objects.has(c.sceneObjectId));

  const scale = props(table, 'Transform').scale;
  const base = 0.41648;
  // Match the original support plane under the slightly raised marquetry.
  const old = props(top, 'Transform');
  const surface = (old.translate[1] + old.scale[1] * props(top, 'Mesh').geometry.height / 2) * scale[1];
  old.translate = [0, base / scale[1], 0];
  old.scale = scale.map(v => 1 / v);
  const mesh = props(top, 'Mesh');
  mesh.geometry = tabletop(surface - base);
  mesh.edgeMaterialId = edgeMaterialId;
  return tree;
}
