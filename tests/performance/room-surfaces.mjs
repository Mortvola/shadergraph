import { applyFinishes, finishGraph } from './room-finishes.mjs';

// One rule per original material. Restrict shared materials to the named
// furniture group and, where necessary, specific parts within that group.
const rules = new Map([
  // Source, category, group, linear gain, metallic, roughness, optional parts.
  ['Room • Antique brass', ['Metal', 'Upright piano', 1.9, 0.82, 0.39,
    ['Hinge', 'Left hinge pin', 'Right hinge pin', 'Pedal', 'Pedal toe']]],
  ['Study • Burnished bronze', ['Metal', 'Coffee table', 3.5, 0.76, 0.43, ['Brass pull']]],
  ['Study • Smoked chrome', ['Metal', 'Practice stool', 5.8, 0.81, 0.46]],
  ['Study • Sage linen', ['Fabric', 'Leather sofa', 5, 0, 0.94]],
  ['Study • Folded linen', ['Fabric', 'Leather sofa', 5.3, 0, 0.93]],
  ['Study • Canvas shell', ['Fabric', 'Instrument case', 5.5, 0, 0.89]],
  ['Study • Gig bag canvas', ['Fabric', 'Instrument case', 5.1, 0, 0.9]],
  ['Study • Zipped pocket', ['Fabric', 'Instrument case', 4.7, 0, 0.87]],
  ['Study • Canvas welting', ['Fabric', 'Instrument case', 3, 0, 0.8]],
  ['Study • Ebonised frames', ['Paint', 'Architecture', 4.3, 0, 0.46]],
  ['Study • Blacked steel', ['Paint', 'Music stand', 4, 0, 0.55]],
  ['Study • Main carpet', ['Floor', 'Architecture', 1.95, 0, 0.97]],
  ['Study • Carpet by door', ['Floor', 'Entrance hall', 1.65, 0, 0.97]],
  ['Study • Entry mat', ['Floor', 'Entrance hall', 2.1, 0, 0.95]],
]);

export function surfaceFinish(group, part, material) {
  const rule = rules.get(material);
  if (!rule) return;
  const [category, owner, Gain, Metallic, Roughness, parts] = rule;
  if (group !== owner || (parts && !parts.includes(part))) return;
  return { category, name: category + ' • ' + material.split(' • ').at(-1), values: { Gain, Metallic, Roughness } };
}

export function surfaceGraph(texture) {
  return finishGraph(texture, 'Surface', 1, [['Metallic', 0, 'metallic'], ['Roughness', 0.65, 'roughness']]);
}

export function applySurfaces(content) {
  return applyFinishes(content, {
    folder: 'Room finishes/PBR surfaces/', name: 'PBR • Interior finishes', graph: surfaceGraph,
    sample: 'Study • Sage linen', select: surfaceFinish,
  });
}
