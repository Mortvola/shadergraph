/* global window, document, GPUMapMode, GPUBufferUsage, GPUTextureUsage, performance */
import { check } from '../inspector/input.mjs';
import { gpu } from '../../src/Renderer/Gpu';
import { brdfTable } from '../../src/Environment/BrdfTable';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { standardPbr } from '../../src/Renderer/shaders/descriptors/StandardPbr';
import Scene from '../../src/Scene/Types/Scene';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import { createViewport, waitForMeshes } from '../performance/room-fixture.mjs';
import { installTintMaterial } from './tint-material.mjs';
import { compareReflections } from './ssr-comparison.mjs';
import { installTrace, modes } from './ssr-pass.mjs';

function fixture(renderer) {
  const scene = new Scene(1);
  const nodes = [];
  function add(name, components) {
    const id = nodes.length + 1;
    const object = SceneObject.fromDescriptor({ name, id, components: Object.keys(components) },
      new Map(Object.entries(components)));
    const node = new SceneNode(id, scene.id, object, scene);
    nodes[0]?.addNode(node);
    nodes.push(node);
    return node;
  }
  const root = add('Screen-space study', { Transform: {} });
  const eye = add('Camera', { Transform: {}, Camera: { projection: 'Perspective',
    fieldOfView: 60, orthographicSize: 2.25, nearClip: 0.1, farClip: 30 } });
  const key = add('Key', { Transform: {}, Light: { lightType: 'directional',
    color: [6, 6, 6, 1], castShadows: false } });
  function material(id, rgb, roughness = 0.8) {
    const properties = [
      { name: 'baseColor', propertyId: 'baseColor', builtin: false, value: { dataType: 'color', value: [...rgb, 1] } },
      { name: 'roughness', propertyId: 'roughness', builtin: false, value: { dataType: 'float', value: roughness } },
    ];
    materialManager.materialItems.set(id, new MaterialItem(materialManager,
      { id, name: 'Target ' + id, shaderId: standardPbr.id, properties }));
    return id;
  }
  const gloss = material(10, [0.11, 0.13, 0.2], 0.08);
  const green = material(11, [0.01, 1, 0.01]);
  const red = material(12, [1, 0.01, 0.01]);
  const ink = material(13, [0, 0, 0]);
  const box = (name, translate, scale, materialId, angle = 0) => add(name, {
    Transform: { translate, scale, rotate: [0, angle, 0] }, Cube: { materialId, castShadows: false },
  });
  // The center ray reflects along (sqrt(3)/2, 0, -1/2) from z = -2.5.
  const receiver = box('Polished plate', [-0.00866, 0, -2.505], [1.6, 2.4, 0.02], gloss, Math.PI / 3);
  installTintMaterial();
  box('Legacy control', [-1.39, 0, -3.31], [0.5, 1.85, 0.02], 2);
  const a = box('A', [1.39, 0, -3.31], [0.86, 1.85, 0.02], green);
  const b = box('B', [2.60, 0, -4.01], [0.68, 1.85, 0.02], red);
  const caster = add('Off-screen caster', { Transform: { translate: [1.39, 0, -1], scale: [0.65, 1, 0.05] },
    Cube: { materialId: ink, castShadows: true } });
  caster.renderNode.enabled = false;
  const letters = [];
  for (const [label, x, z, rows] of [
    ['A', 1.39, -3.29, ['010', '101', '111', '101', '101']],
    ['B', 2.60, -3.99, ['110', '101', '110', '101', '110']],
  ]) {
    rows.forEach((row, j) => [...row].forEach((bit, i) => {
      if (bit === '1') letters.push(box(label + ' ink', [x + (i - 1) * 0.10, 0.8 - j * 0.1, z],
        [0.1, 0.1, 0.01], ink));
    }));
  }
  renderer.scene.addNode(root.renderNode);
  renderer.viewMode = 'output';
  renderer.playback = { outputCameraRuntime: eye.cameraRuntime, shaderTime: 0 };
  return { eye, key, receiver, caster, a, b, ink: letters, nodes: nodes.filter(n => n.cubeRuntime),
    dispose() {
      renderer.playback = undefined;
      renderer.scene.removeNode(root.renderNode);
      for (const n of nodes.reverse()) n.releaseBindings();
    } };
}

// Readback is deliberately outside the frame path. Verify the last partial
// row/column as well as the valid and empty regions of the odd-size image.
async function readSource(texture) {
  const { device } = gpu;
  const { width, height } = texture;
  const bytesPerRow = Math.ceil(width * 8 / 256) * 256;
  const buffer = device.createBuffer({ size: height * bytesPerRow,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const values = new Float16Array(buffer.getMappedRange());
    check(width === 241 && height === 181 && values.every(Number.isFinite), 'Invalid HDR source');
    const at = (x, y) => {
      const offset = Math.floor(y / 2) * bytesPerRow / 2 + Math.floor(x / 2) * 4;
      return [...values.slice(offset, offset + 4)];
    };
    check(at(480, 360).every(v => v === 0) && at(240, 180)[3] === 1, 'Incorrect source validity');
    return { a: at(372, 180), b: at(442, 180), last: at(480, 180) };
  } finally {
    buffer.destroy();
  }
}

async function environment(renderer) {
  const { device } = gpu;
  const cube = () => device.createTexture({ size: [1, 1, 6], format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(uniform, 0, new Float32Array([1, 1, 0, -1]));
  const diffuse = cube(), specular = cube();
  function fill(texture, value) {
    const rgba = Array.isArray(value) ? value : [value, value, value, 1];
    const data = new Float16Array(Array(6).fill(rgba).flat());
    device.queue.writeTexture({ texture }, data, { bytesPerRow: 8, rowsPerImage: 1 }, [1, 1, 6]);
  }
  fill(specular, 16);
  const views = { diffuse: diffuse.createView({ dimension: 'cube' }),
    specular: specular.createView({ dimension: 'cube' }) };
  renderer.environment = { binding: { cube: views, uniform, brdf: await brdfTable() },
    flush() {} };
  return {
    set(value) { fill(diffuse, value); },
    specular(value) { fill(specular, value); },
    intensity(value) { device.queue.writeBuffer(uniform, 0, new Float32Array([value])); },
    dispose() {
      diffuse.destroy();
      specular.destroy();
      uniform.destroy();
    },
  };
}

const green = ([r, g, b]) => g > 180 && g > r && g > b;
const black = ([r, g, b]) => r + g + b === 0;

window.ssrTest = async () => {
  const start = performance.now();
  const { renderer, canvas } = await createViewport();
  const device = gpu.device;
  device.pushErrorScope('validation');
  const copy = document.createElement('canvas');
  const width = canvas.width = copy.width = 481;
  const height = canvas.height = copy.height = 361;
  renderer.setViewportPixelSize(width, height, width / height);
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  const lab = fixture(renderer);
  const images = {};
  const report = {};
  let study, sky;
  async function draw(label) {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    ctx.drawImage(canvas, 0, 0);
    if (label) images[label] = copy.toDataURL();
    const pixel = ctx.getImageData(240, 180, 1, 1).data;
    if (label) report[label] = [...pixel];
    return pixel;
  }
  try {
    await waitForMeshes(lab.nodes, start);
    await draw('control');
    study = await installTrace(renderer);
    for (const mode of modes) {
      study.select(mode, 0.03);
      await draw(mode);
    }
    check(black(ctx.getImageData(372, 180, 1, 1).data), 'Rough material traced rays');
    study.select('hit', 0.03);
    check(green(report.hit) && report.confidence[0] > 0 && report.steps[0] > 0 && report.steps[0] < 255,
      'Expected first hit on A');
    check(Math.abs(report.distance[0] * 6 / 255 - 1.6) < 0.04, 'Incorrect perspective hit distance');
    report.direct = await readSource(study.texture);
    check(report.direct.a[1] > 1 && report.direct.b[0] > 1, 'HDR was clipped or flipped');
    lab.key.lightRuntime.castShadows = true;
    lab.caster.renderNode.enabled = true;
    await draw('shadow');
    report.shadowSource = await readSource(study.texture);
    check(report.shadowSource.a[1] < 0.1 && report.shadowSource.b[0] > 1, 'Missing main-view shadow in source');
    lab.caster.renderNode.enabled = false;
    lab.key.lightRuntime.castShadows = false;
    check(green(await draw()), 'Shadow persisted after removing caster');
    lab.ink.forEach(n => { n.renderNode.enabled = false; });
    lab.a.renderNode.enabled = false;
    const [r, g] = await draw('far');
    check(r > g && r > 180, 'Expected B behind A');
    check((await readSource(study.texture)).a[3] === 0, 'Stale A in source');
    lab.b.renderNode.enabled = false;
    check(black(await draw('clear')), 'Stale or self reflection');
    check(ctx.getImageData(0, 0, width, height).data.every((v, i) => i % 4 === 3 || !v),
      'Self-hit elsewhere on the plate');
    lab.a.renderNode.enabled = lab.b.renderNode.enabled = true;
    lab.eye.cameraRuntime.projection = 'Orthographic';
    check(green(await draw('ortho')), 'Expected parallel rays to reach A');
    check(green(ctx.getImageData(240, 123, 1, 1).data), 'Off-axis orthographic ray diverged');
    study.select('distance', 0.03);
    check(Math.abs((await draw())[0] * 6 / 255 - 1.6) < 0.04, 'Incorrect orthographic distance');
    lab.b.renderNode.enabled = false;
    const target = lab.a.transformRuntime;
    report.sweep = [];
    for (const thickness of [0.005, 0.015, 0.03, 0.06, 0.12]) {
      study.select('hit', thickness);
      target.setScale(0.06, 1.85, 0.02);
      target.setPosition(1.39, 0, -3.31);
      await draw();
      const leg = ctx.getImageData(225, 180, 31, 1).data;
      const hits = leg.filter((value, i) => i % 4 === 1 && value > 180).length;
      // The ray passes through the opening before reaching the wall's
      // left edge at x=1.49. Excess thickness invents a hit at that edge.
      target.setScale(0.86, 1.85, 0.02);
      target.setPosition(1.92, 0, -3.31);
      report.sweep.push({ thickness, hits, leakage: !black(await draw()) });
    }
    study.select('hit', 0.03);
    const [thin, , selected, , thick] = report.sweep;
    check(selected.hits > 0 && selected.hits >= thin.hits && !selected.leakage && thick.leakage,
      'Unexpected leg coverage or wall edge ' + JSON.stringify(report.sweep));
    // Center ray exits before reaching A. Check that clamping to an edge texel
    // cannot manufacture a hit. The screen edge is now at x=1.33.
    target.setPosition(1.39, 0, -3.31);
    lab.eye.cameraRuntime.orthographicSize = 1;
    check(black(await draw('exit')), 'Accepted a hit beyond the viewport');
    check((await readSource(study.texture)).last[1] > 1, 'Expected lit last column');
    lab.eye.cameraRuntime.orthographicSize = 2.25;
    target.setPosition(1.39, 0, -1.71);
    lab.receiver.transformRuntime.setRotation(0, Math.PI / 6, 0);
    check(black(await draw('backface')), 'Accepted back face');
    lab.receiver.transformRuntime.setRotation(0, Math.PI / 3, 0);
    lab.eye.cameraRuntime.orthographicSize = 6;
    target.setPosition(4.85, 0, -5.31);
    check(green(await draw()), 'Expected a hit at 5.6 m');
    target.setPosition(5.54, 0, -5.71);
    check(black(await draw('cap')), 'Exceeded six metre limit');
    lab.eye.cameraRuntime.orthographicSize = 2.25;
    target.setPosition(1.39, 0, -3.31);
    lab.eye.cameraRuntime.projection = 'Perspective';
    lab.b.renderNode.enabled = true;
    lab.ink.forEach(n => { n.renderNode.enabled = true; });
    study.dispose();
    await draw('restored');
    check(images.restored === images.control, 'Original lighting changed');
    delete images.restored;
    lab.key.renderNode.enabled = false;
    sky = await environment(renderer);
    sky.set(2);
    await draw();
    study = await installTrace(renderer);
    check(green(await draw('diffuse')), 'Missing diffuse environment response');
    report.diffuseSource = await readSource(study.texture);
    sky.set(0);
    check(black(await draw()), 'Previous frame or specular lighting leaked');
    const dark = (await readSource(study.texture)).a;
    check(dark[3] === 1 && dark.slice(0, 3).every(v => v === 0), 'Expected valid black with specular only');
    study.dispose();
    lab.key.renderNode.enabled = true;
    report.blend = await compareReflections(renderer, lab, sky, draw, ctx, report.direct.a);
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return { images, report };
  } finally {
    study?.dispose();
    sky?.dispose();
    lab.dispose();
    renderer.clearCanvas(canvas);
  }
};
