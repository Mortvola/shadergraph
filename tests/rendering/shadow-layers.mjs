import { mat4 } from 'wgpu-matrix';
import { check } from '../inspector/input.mjs';

// Use real pass caches, owner assignment and projection uploads. Intercept
// layer submission to check exact face order, empty clears and timer endpoints.
export function verifyShadowLayers(renderer, writes) {
  const point = renderer.pointShadows[0], spot = renderer.spotShadows;
  const depth = point.depthPass;
  const render = depth.renderLayer;
  const batch = {
    mesh: { bounds: { min: [-0.25, -0.25, -0.25], max: [0.25, 0.25, 0.25] }, indexCount: 36 },
    modelMatrices: mat4.translation([2, 0, 0]),
  };
  const casters = new Map([[batch, [{ firstInstance: 0, count: 1 }]]]);
  const position = [0, 0, 0, 1];
  const cone = { position, directionToLight: [0, 0, 1, 0], range: 10, outerAngle: 60 };
  const owner = { props: { pointCastShadows: true, spotCastShadows: true }, directionToLight: cone.directionToLight };
  const layers = [];
  depth.renderLayer = (_, layer, ranges, label, times) => {
    layers.push({ face: point.layers.indexOf(layer), filled: ranges.has(batch), times });
  };
  const timer = () => ({ first: { beginningOfPassWriteIndex: 2 }, last: { endOfPassWriteIndex: 3 } });
  const uploads = () => point.layers.reduce((n, l) => n + (writes.get(l.matrixBuffer) ?? 0), 0);
  const initial = uploads();
  function cube(faces, filled, distance = 10) {
    layers.length = 0;
    point.render(null, casters, position, distance, timer);
    check(layers.map(l => l.face).join() === faces, 'Unexpected faces ' + JSON.stringify(layers));
    check(layers.filter(l => l.filled).map(l => l.face).join() === filled, 'Unexpected caster coverage');
    if (layers.length) check(layers[0].times?.beginningOfPassWriteIndex === 2
      && layers.at(-1).times?.endOfPassWriteIndex === 3, 'Incomplete point timestamps');
  }
  function spotlight(expected, filled) {
    layers.length = 0;
    spot.render(null, casters, cone);
    check(layers.length === Number(expected) && layers[0]?.filled === filled, 'Unexpected spot redraw');
  }
  try {
    renderer.assignPointShadowSlots([owner], false);
    renderer.assignSpotShadowSlot([owner], false);
    cube('0,1,2,3,4,5', '0');
    spotlight(true, false);
    cube('', '');
    spotlight(false);
    batch.modelMatrices[12] = 3;
    cube('0', '0');
    spotlight(false);
    batch.modelMatrices = mat4.translation([0, 0, -3]);
    cube('0,5', '5');
    spotlight(true, true);
    casters.clear();
    cube('5', '');
    spotlight(true, false);
    check(uploads() === initial + 6, 'Caster edits rewrote cube projections');
    cube('0,1,2,3,4,5', '', 12);
    cone.outerAngle = 45;
    spotlight(true, false);
    spotlight(false);
    const other = { ...owner };
    renderer.assignPointShadowSlots([other], true);
    renderer.assignSpotShadowSlot([other], true);
    check(renderer.pointShadowOwners[0] === owner && renderer.spotShadowOwner === owner,
      'Capture replaced viewport owners');
    cube('0,1,2,3,4,5', '', 12);
    spotlight(true, false);
    renderer.assignPointShadowSlots([other], false);
    renderer.assignSpotShadowSlot([other], false);
    cube('0,1,2,3,4,5', '', 12);
    spotlight(true, false);
  } finally {
    depth.renderLayer = render;
    renderer.assignPointShadowSlots([], false);
    renderer.assignSpotShadowSlot([], false);
  }
}
