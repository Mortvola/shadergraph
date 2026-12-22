/* global window, AbortController */
import { gpu } from '../../src/Renderer/Gpu';
import { compareField } from './indirect-gpu.mjs';
import { GeometryBuilder } from '../../src/Renderer/Drawables/Geometry';
import { cube } from '../../src/Renderer/Drawables/Shapes/cube';
import { snapshot } from '../../src/Renderer/Indirect/Snapshot';
import { irradiance } from '../../src/Renderer/Indirect/Transport';
import { bakeIndirect } from '../../src/Renderer/Indirect/Bake';
import { sampleField } from '../../src/Renderer/Indirect/Probes';
import { check } from '../inspector/input.mjs';
import study from '../performance/rendering-r6.3.json';

const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const black = { albedo: [0,0,0] };
function quad(key, points, material = black) {
  const builder = new GeometryBuilder(4,6);
  for (const [x,y,z] of points) builder.addVertex(x,y,z,[0,1,0],null);
  builder.addFace([0,1,2,3]);
  return { key, geometry: builder.finish(), transform: identity, fixed: true, receive: false, material };
}
function block(key, [a,b]) {
  const transform = identity.slice();
  for (let k = 0; k < 3; k++) {
    transform[k*5] = b[k]-a[k];
    transform[12+k] = (a[k]+b[k])/2;
  }
  return { key, geometry: cube(), transform, fixed: true, receive: false, material: black };
}

function enclosure() {
  const { width: w, depth: d, partition: [h,z], bench, piano, sofa } = study[0].inputs;
  const high = 3.2004, low = 2.4384;
  const room = [
    quad('rear', [[0,0,0],[w,0,0],[w,low,0],[0,high,0]]),
    quad('front', [[0,0,d],[0,high,d],[w,low,d],[w,0,d]]),
    quad('east', [[w,0,0],[w,0,d],[w,low,d],[w,low,0]]),
    quad('west', [[0,0,0],[0,h,0],[0,h,z],[0,0,z]]),
    quad('roof', [[0,high,0],[w,low,0],[w,low,d],[0,high,d]]),
    block('piano',piano), block('sofa',sofa),
    block('seat',[[bench[0][0],bench[1][1]-0.08,bench[0][2]],bench[1]]),
  ];
  const gap = quad('gap', [[0,h,0],[0,high,0],[0,high,z],[0,h,z]]);
  const passage = quad('passage', [[0,0,z],[0,high,z],[0,high,d],[0,0,d]]);
  const stats = {};
  for (const [mode, seals] of Object.entries({ open: [], gap: [passage], passage: [gap], closed: [gap,passage] })) {
    const scene = snapshot([...room,...seals], [], [2,2,2]);
    let sum = 0;
    for (let x = 0; x < 48; x++) for (let y = 0; y < 64; y++) {
      const p = [(x+0.5)*w/48, 0.01, (y+0.5)*d/64];
      sum += irradiance(scene,p,[0,1,0],512)[0];
    }
    stats[mode] = sum/(48*64);
    check(Math.abs(stats[mode]-study[0].spill[mode]) < 0.001, 'R6.3 spill ' + JSON.stringify(stats));
  }
  check(stats.closed === 0, 'Leaking enclosure');
  return stats;
}

window.verifyIndirect = async () => {
  const spill = enclosure();
  const ceiling = quad('ceiling', [[-4,1,-4],[4,1,-4],[4,1,4],[-4,1,4]], { albedo: [0.5,0.5,0.5] });
  const floor = quad('floor', [[-1,0,-1],[-1,0,1],[1,0,1],[1,0,-1]]);
  floor.receive = true;
  const lamp = { key: 'lamp', type: 'point', position: [0,0.6,0], color: [Math.PI,Math.PI,Math.PI],
    radiusSquared: 0.01 };
  const point = [0,0,0], up = [0,1,0];
  const neutral = snapshot([floor,ceiling],[lamp]);
  const sample = s => irradiance(s,point,up,1024);
  const gray = sample(neutral);
  check(gray[0] > 0.1 && gray.every(x => x === gray[0]), 'Neutral enclosure ' + gray);
  check(sample(snapshot([floor],[lamp])).every(x => !x), 'Direct light baked into receiver');
  const spot = { ...lamp, type: 'spot', range: 4, inner: 0.95, outer: 0.8, toward: [0,-1,0] };
  const cone = sample(snapshot([ceiling],[spot]));
  check(cone[0] > 0 && cone[0] < gray[0], 'Spot attenuation');
  check(!sample(snapshot([ceiling],[{ ...spot, toward: up }]))[0], 'Spot backside');
  const sun = { ...lamp, type: 'directional', toward: [0,-1,0] };
  check(sample(snapshot([ceiling],[sun]))[0] > 0.45, 'Directional light');
  const blocker = { ...floor, transform: identity.slice() };
  blocker.transform[0] = blocker.transform[10] = 5;
  check(!sample(snapshot([ceiling,blocker],[sun]))[0], 'Shadow segment ignored blocker');
  let duplicate = false;
  try { snapshot([], [lamp, lamp]); } catch (e) { duplicate = e instanceof RangeError; }
  check(duplicate, 'Repeated source accepted');
  ceiling.material.albedo = [0.8,0.1,0.05];
  const table = block('table',[[-0.5,0.2,-0.5],[0.5,0.3,0.5]]);
  const shadow = sample(snapshot([floor, ceiling, table],[lamp]));
  table.fixed = false;
  table.material = { ...black, emission: [30,30,30] };
  const scene = snapshot([floor, ceiling, table],[lamp]);
  const red = sample(scene);
  check(red[0] > 7*red[1] && red[0] > shadow[0] && shadow[0] > 0, 'Bleed or partial occlusion');
  table.transform[12] += 1;
  check(sample(snapshot([floor, ceiling, table],[lamp])).join() === red.join(), 'Movable light imprint');
  lamp.color.fill(0);
  ceiling.material.albedo.fill(0);
  check(sample(scene).join() === red.join() && sample(neutral).join() === gray.join(), 'Snapshot changed');
  const metallic = snapshot([{ ...ceiling, material: { albedo: [1,1,1], metallic: 1 } }],
    [{ ...lamp, color: [1,1,1] }]);
  check(!sample(metallic)[0], 'Metallic diffuse bounce');
  const grid = { min: [-0.5,0.1,-0.5], max: [0.5,0.8,0.5], size: [2,2,2] };
  const settings = { grid, atlas: { size: 32, density: 8 }, samples: 64, probeSamples: 512 };
  const baked = await bakeIndirect(scene, settings);
  check(baked.covered === 256 && baked.levels.length === 3 && !baked.replacesEnvironmentDiffuse, 'Coverage');
  for (const level of baked.levels) {
    check(level[0] > level[1] && level[3] === 1 && level.at(-1) === 0, 'Padding or mip coverage');
  }
  const lookup = n => sampleField(scene,baked.field,[0,0.45,0],n)[0];
  check(lookup(up) > lookup([1,0,0]) && lookup([1,0,0]) > lookup([0,-1,0]), 'Directional response');
  const lit = quad('source', [[1,-2,-2],[1,-2,2],[1,2,2],[1,2,-2]], { ...black, emission: [3,0,0] });
  const wall = quad('wall', [[0,-2,-2],[0,-2,2],[0,2,2],[0,2,-2]]);
  duplicate = false;
  try { snapshot([lit], [{ ...lamp, key: lit.key }]); } catch (e) { duplicate = e instanceof RangeError; }
  check(duplicate, 'Emissive mesh and analytic source counted twice');
  const split = snapshot([wall,lit],[]);
  const partition = await bakeIndirect(split,settings);
  const { field } = partition;
  const side = x => sampleField(split,field,[x,0.4,0],[1,0,0]);
  check(side(0.1)[0] > 0 && side(-0.1)[0] === 0, 'Probe interpolation crossed partition');
  const mirrored = { ...lit, transform: identity.slice() };
  mirrored.transform[0] = -1;
  const reflectedLight = irradiance(snapshot([mirrored],[]),point,[-1,0,0],512);
  check(reflectedLight[0] > 1 && !reflectedLight[1], 'Mirrored emitter facing');
  const inside = await bakeIndirect(snapshot([block('solid',[[-2,-2,-2],[2,2,2]])],[]),settings);
  check(!inside.field.valid.some(Boolean), 'Probe inside solid');
  check(await gpu.ready(), 'Missing GPU');
  const { device } = gpu;
  device.pushErrorScope('validation');
  const sides = await compareField(device,split,partition,[
    [[0.1,0.4,0],[1,0,0]], [[-0.1,0.4,0],[1,0,0]], [[2,0.4,0],up],
  ]);
  const directions = await compareField(device,scene,baked,[up,[1,0,0],[0,-1,0]].map(n => [[0,0.45,0],n]));
  const empty = await compareField(device,split,
    { ...partition, visibility: new Uint32Array(partition.visibility.length) }, [[[0.2,0.4,0],up]]);
  const error = await device.popErrorScope();
  check(!error,error?.message);
  check(sides.relative < 1e-5 && !sides.mismatches && !directions.mismatches && directions.relative < 1e-5,
    'GPU disagrees with CPU at partition or rotated normals ' + JSON.stringify({ sides,directions }));
  check(empty.mismatches === 1, 'Empty GPU mask failed to request fallback');
  field.valid.fill(0);
  check(!side(0.1), 'Missing neighbors need live fallback');
  const sky = snapshot([floor],[],[0.1,0.2,0.3]);
  const ambient = await bakeIndirect(sky, settings);
  check(ambient.replacesEnvironmentDiffuse && Math.abs(ambient.levels[0][0]-0.1)<1e-6, 'Environment ownership');
  const reflected = snapshot([{ ...ceiling, material: { albedo: [1,1,1] } }],[],[1,1,1]);
  check(irradiance(reflected,point,up,512,2)[0] === 1 && sample(reflected)[0] < 0.1, 'Second bounce');
  const cancel = new AbortController();
  cancel.abort();
  await bakeIndirect(scene, { ...settings, signal: cancel.signal }).then(
    () => check(false, 'Cancelled bake published'), e => check(e.name === 'AbortError', e.message));
  return { spill, gray, red, shadow, sides, directions };
};
