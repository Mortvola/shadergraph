import { applyFinishes, finishGraph } from './room-finishes.mjs';

// R1.6.1 selection is scoped to a furniture subtree. The source materials
// also appear on the bench, side tables and accessories.
const piano = new Map([
  ['Rosewood', [4.2, 0.43, 0.8, 0.19]],
  ['Room • Piano nameboard', [3.9, 0.42, 0.68, 0.2]],
  ['Study • Vertical sapele', [5.1, 0.46, 0.86, 0.19]],
  ['Study • Piano lower case', [6.2, 0.47, 0.78, 0.21]],
  ['Study • Polished mahogany', [6.1, 0.43, 0.92, 0.16]],
  ['Study • Piano lid', [5, 0.41, 0.95, 0.15]],
  ['Study • Piano edge', [3.8, 0.4, 0.9, 0.18]],
  ['Study • Turned mahogany', [5, 0.44, 0.84, 0.2]],
  ['Study • Piano front', [2.8, 0.48, 0.74, 0.22]],
]);
const table = new Map([
  ['Room • Walnut burl', [2.85, 0.52, 0.64, 0.29]],
  ['Study • Crotch walnut', [4.7, 0.5, 0.78, 0.24]],
  ['Study • Moulded walnut', [4.25, 0.42, 0.88, 0.2]],
  ['Study • Carved acanthus', [3.6, 0.58, 0.54, 0.32]],
  ['Study • Drawer veneer', [5.8, 0.52, 0.7, 0.26]],
  ['Study • Table inlay', [5.7, 0.48, 0.95, 0.29]],
  ['Study • Reeded stiles', [4.65, 0.55, 0.65, 0.28]],
  ['Study • Short twist', [3.6, 0.56, 0.6, 0.3]],
  ['Study • Long twist', [3.6, 0.56, 0.6, 0.3]],
]);

export function woodFinish(group, part, material) {
  const lacquer = group === 'Upright piano';
  if (!lacquer && group !== 'Coffee table') return;
  if (lacquer && (material === 'Rosewood' && part !== 'Ledge' ||
    ['Metronome', 'Metronome plinth', 'Lid shadow'].includes(part))) return;
  const finish = (lacquer ? piano : table).get(material);
  if (!finish) return;
  const [gain, roughness, clearCoat, coatRoughness] = finish;
  const name = (lacquer ? 'Lacquer • ' : 'Varnish • ') + material.split(' • ').at(-1);
  return { name, gain, roughness, clearCoat, coatRoughness };
}

// Keep the photographed veneer and inlay together. Adjust the linear base
// reflectance independently of the two specular lobes.
export function woodGraph(texture) {
  return finishGraph(texture, 'Veneer', 4, [
    ['BaseRoughness', 0.5, 'roughness'], ['ClearCoat', 0.8, 'clearCoat'], ['CoatRoughness', 0.2, 'coatRoughness'],
  ]);
}

export function applyWoodFinishes(content) {
  return applyFinishes(content, {
    folder: 'Room finishes/PBR wood/', name: 'PBR • Finished wood', graph: woodGraph, sample: 'Study • Table inlay',
    select(group, part, material) {
      const f = woodFinish(group, part, material);
      if (!f) return;
      return { name: f.name, category: group, values: { Gain: f.gain, BaseRoughness: f.roughness,
        ClearCoat: f.clearCoat, CoatRoughness: f.coatRoughness } };
    },
  });
}
