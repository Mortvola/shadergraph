/* global window, document, GPUTextureUsage, performance, setTimeout */
import { vec4 } from 'wgpu-matrix';
import Renderer from '../../../src/Renderer/Renderer';
import { gpu } from '../../../src/Renderer/Gpu';
import Scene from '../../../src/Scene/Types/Scene';
import SceneNode from '../../../src/Scene/Types/SceneNode';
import SceneObject from '../../../src/Scene/Types/SceneObject';
import { textureManager } from '../../../src/Renderer/Textures/TextureManager';
import { shaderManager } from '../../../src/Renderer/shaders/ShaderManager';
import { materialManager } from '../../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../../src/Renderer/Materials/MaterialItem';
import { check } from '../../inspector/input.mjs';
import { comparisonSheet, rotationSheet } from './sheets.mjs';
import { profiles, rotations, studio, subjects, surfaceShader, swatches } from './studio.mjs';

function canvas(width, height) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

function texture(name, rgb) {
  const size = ['Walnut', 'Checker', 'Lagoon'].includes(name) ? 512 : 4;
  const image = canvas(size, size);
  const ctx = image.getContext('2d');
  const pixels = ctx.createImageData(size, size);
  let seed = 123;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  const rings = Array.from({ length: 1024 }, random);
  function grain(t) {
    const n = Math.floor(t);
    return rings[n] + (rings[n + 1] - rings[n]) * (t - n);
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const noise = random();
      let gain = 1;
      if (name === 'Checker') gain = ((x >> 6) + (y >> 6)) % 2 ? 1 : 0.29;
      if (name === 'Lagoon') gain += 0.18 * noise + 0.045 * (Math.sin(x * 1.6) + Math.cos(y * 1.8));
      if (name === 'Walnut') {
        const v = 100 + y + 4 * Math.sin(x / 122 + y / 38) + 2 * Math.sin(y / 17 + x / 72);
        gain += 0.23 * grain(v / 18) + 0.13 * grain(v / 3) + 0.16 * grain(v * 1.4) + 0.06 * noise;
      }
      const offset = (y * size + x) * 4;
      for (let i = 0; i < 3; i++) pixels.data[offset + i] = rgb[i] * gain;
      pixels.data[offset + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  if (name === 'Checker') {
    // A symmetric checker alone cannot reveal a reflection.
    ctx.fillStyle = '#ef5732';
    ctx.fillRect(0, 0, 512, 13);
    ctx.fillStyle = '#21bacb';
    ctx.fillRect(0, 0, 13, 512);
    ctx.fillStyle = '#e24c29';
    ctx.fillRect(189, 221, 134, 70);
    ctx.fillStyle = 'white';
    ctx.font = 'bold 44px sans-serif';
    ctx.fillText('U →', 216, 270);
    ctx.fillStyle = '#19c4e0';
    ctx.fillRect(296, 269, 15, 15);
  }
  return image;
}

function setupMaterials(device) {
  const descriptor = surfaceShader(1);
  shaderManager.shaders.set(1, { id: 1, descriptor });
  const materials = {};
  for (const [name, rgb] of Object.entries(swatches)) {
    const id = Object.keys(materials).length + 1;
    materials[name] = id;
    const image = texture(name, rgb);
    const size = [image.width, image.height];
    const target = device.createTexture({ size, format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    device.queue.copyExternalImageToTexture({ source: image }, { texture: target }, size);
    textureManager.textures.set(id, { id, texture: target });
    const properties = [{ propertyId: 'studio-surface', name: 'Surface', builtin: false,
      value: { dataType: 'texture2D', value: id } }];
    const item = new MaterialItem(materialManager, { id, name, shaderId: 1, properties });
    item.syncShader(descriptor);
    materialManager.materialItems.set(id, item);
  }
  return materials;
}

// Sample the asymmetric registration marks at known coordinates on the three
// visible planar regions. A mirrored UV axis moves the cyan mark off its target.
function verifyOrientation(model, view, pixels, frame, size, bevel = 0) {
  const [w, h, d] = size;
  const sample = point => {
    const world = vec4.transformMat4([...point, 1], model.renderNode.transform);
    const clip = vec4.transformMat4(world, view.viewProjection);
    const x = Math.floor((1 + clip[0] / clip[3]) * frame.width / 2);
    const y = Math.floor((1 - clip[1] / clip[3]) * frame.height / 2);
    return pixels.slice((y * frame.width + x) * 4, (y * frame.width + x) * 4 + 3);
  };
  const geometry = model.meshRuntime.geometry;
  // On a beveled cylinder V includes the chord lengths of both quarter arcs.
  const segments = geometry.bevelSegments ?? 1;
  const length = h - 2 * bevel + 4 * segments * bevel * Math.sin(Math.PI / (4 * segments));
  const faces = geometry.type === 'sphere' ? [
    (u, v) => {
      const r = geometry.radius * Math.cos(Math.PI * v);
      return [Math.sin(2 * Math.PI * u) * r, -geometry.radius * Math.sin(Math.PI * v), Math.cos(2 * Math.PI * u) * r];
    },
  ] : geometry.type === 'capsule' ? [
    (u, v) => {
      const { height, radius, hemisphereSegments: n } = geometry;
      const span = height - 2 * radius + 4 * n * radius * Math.sin(Math.PI / (4 * n));
      return [Math.sin(2 * Math.PI * u) * radius, -v * span, Math.cos(2 * Math.PI * u) * radius];
    },
  ] : geometry.type === 'cone' ? [
    (u, v) => {
      const r = (0.5 - v) * geometry.topRadius + (0.5 + v) * geometry.bottomRadius;
      return [Math.sin(2 * Math.PI * u) * r, -v * h, Math.cos(2 * Math.PI * u) * r];
    },
  ] : geometry.type === 'cylinder' ? [
    (u, v) => [Math.sin(2 * Math.PI * u) * w / 2, -v * length, Math.cos(2 * Math.PI * u) * d / 2],
    (u, v) => [u * (w - 2 * bevel), h / 2, v * (d - 2 * bevel)],
  ] : [
    (u, v) => [u * w, -v * h, d / 2],
    (u, v) => [w / 2, -v * h, -u * d],
    (u, v) => [u * w, h / 2, v * d],
  ];
  if (geometry.type === 'cone' && geometry.capTop) {
    faces.push((u, v) => [2 * geometry.topRadius * u, h / 2, 2 * geometry.topRadius * v]);
  }
  for (const face of faces) {
    const red = sample(face(-0.1, -0.04));
    const cyan = sample(face(0.093, 0.04));
    check(red[0] > 1.5 * red[2] && cyan[2] > 1.5 * cyan[0],
      'Incorrect UV marker orientation ' + [red, cyan].join(' / '));
  }
}

window.verifyBevels = async (capture = false, captureRotations = false) => {
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  device.pushErrorScope('validation');
  const renderer = await Renderer.create();
  renderer.scene.removeNode(renderer.floor);
  let view;
  renderer.addFrameListener(submitted => { view = submitted; });
  const frame = canvas(1200, 900);
  renderer.setCanvas(frame);
  const sample = canvas(frame.width, frame.height);
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  const materials = setupMaterials(device);
  const sheets = capture ? [comparisonSheet(false), comparisonSheet(true)] : [];
  const rotation = captureRotations ? rotationSheet(rotations.map(([name]) => name)) : undefined;
  const rows = [];
  for (const subject of subjects) {
    const { nodes, target } = studio(subject, 0, materials);
    const scene = new Scene(1);
    const objects = [];
    for (const { name, parent, components } of nodes) {
      const id = objects.length + 1;
      const object = SceneObject.fromDescriptor({ name, id, components: Object.keys(components) },
        new Map(Object.entries(components)));
      const node = new SceneNode(id, scene.id, object, scene);
      if (parent !== null) objects[parent].addNode(node);
      objects.push(node);
      if (components.Camera) renderer.previewCamera = node.cameraRuntime;
    }
    renderer.scene.addNode(objects[0].renderNode);
    renderer.viewMode = 'camera';
    const model = objects[target];
    const row = [];
    let prior;
    async function renderGeometry(geometry) {
      model.sceneObject.components.Mesh.applyModifications({ geometry }, false);
      const deadline = performance.now() + 10000;
      while (objects.some(node => node.meshLoading)) {
        check(!scene.treeError && performance.now() < deadline, scene.treeError || 'Timed out loading studio');
        await new Promise(resolve => setTimeout(resolve, 1));
      }
      check(!scene.treeError, scene.treeError);
      renderer.scene.updateTransforms();
      await renderer.drawScene(performance.now());
      ctx.drawImage(frame, 0, 0);
      return ctx.getImageData(0, 0, frame.width, frame.height).data;
    }
    for (const segments of profiles) {
      const geometry = { bevelRadius: segments ? subject.radius : 0, bevelSegments: segments || 3 };
      const pixels = await renderGeometry(geometry);
      const mesh = model.meshDrawable.drawable.mesh;
      let changed = 0;
      if (prior) {
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] !== prior[i] || pixels[i + 1] !== prior[i + 1] || pixels[i + 2] !== prior[i + 2]) changed++;
        }
      }
      if (subject.surface === 'Checker') verifyOrientation(model, view, pixels, frame, subject.size);
      check(!prior || changed > 500, subject.name + ' missing bevel change at ' + segments);
      const bytes = ['vertices', 'normals', 'texcoords', 'indices'].reduce((sum, key) => sum + mesh.byteLength(key), 0);
      for (const sheet of sheets) sheet.draw(sample, rows.length, row.length);
      row.push({ segments, bytes, vertices: mesh.vertexCount, triangles: mesh.indexCount / 3, changed });
      prior = pixels;
    }
    if (subject.surface === 'Checker') {
      // Keep the same lit texture and camera through a Box-to-Cylinder replacement.
      const height = subject.size[1];
      const pixels = await renderGeometry({ type: 'cylinder', radius: 1, height, radialSegments: 64 });
      verifyOrientation(model, view, pixels, frame, [2, height, 2]);
      const rounded = await renderGeometry({ bevelRadius: 0.2, bevelSegments: 6 });
      verifyOrientation(model, view, rounded, frame, [2, height, 2], 0.2);
      check(rounded.some((v, i) => v !== pixels[i]), 'Lit cylinder did not change after beveling');
      const tapered = { type: 'cone', bottomRadius: 1, height, radialSegments: 64 };
      for (const topRadius of [0, 0.6]) {
        const surface = await renderGeometry({ ...tapered, topRadius });
        verifyOrientation(model, view, surface, frame, [2, height, 2]);
      }
      const shade = await renderGeometry({ capTop: false, capBottom: false });
      verifyOrientation(model, view, shade, frame, [2, height, 2]);
      const ball = await renderGeometry({ type: 'sphere', radius: 0.72, radialSegments: 64, verticalSegments: 32 });
      verifyOrientation(model, view, ball, frame, subject.size);
      const capsule = await renderGeometry({ type: 'capsule', radius: 0.45, height: 1.6, radialSegments: 64 });
      verifyOrientation(model, view, capsule, frame, subject.size);
      const rig = objects[nodes[target].parent];
      model.transformRuntime.setPosition(0, 0.8, 0);
      // Stretch a short frustum to the same height as its baked counterpart.
      // Its silhouette, UVs and lighting should agree, including the slope.
      const frustum = { type: 'cone', height: 1.6, bottomRadius: 0.8, topRadius: 0.25, capTop: false };
      const baked = await renderGeometry(frustum);
      model.transformRuntime.setScale(1, 2, 1);
      const stretched = await renderGeometry({ height: 0.8 });
      const changed = stretched.reduce((sum, value, i) => sum + Number(Math.abs(value - baked[i]) > 3), 0);
      check(changed < 0.001 * baked.length, 'Nonuniform scale changed frustum shading ' + changed);
      model.transformRuntime.setScale(1, 1, 1);
      for (const [rowIndex, x] of [1.25, -1.25].entries()) {
        rig.transformRuntime.setScale(x, 1, 0.8);
        for (const [column, [name, geometry]] of rotations.entries()) {
          const surface = await renderGeometry(geometry);
          try {
            verifyOrientation(model, view, surface, frame, [1.6, 1.6, 1.6], geometry.bevelRadius);
          } catch (error) {
            throw new Error(name + ' at X scale ' + x + ' ' + error.message);
          }
          rotation?.draw(sample, rowIndex, column);
        }
      }
    }
    renderer.previewCamera = undefined;
    renderer.scene.removeNode(objects[0].renderNode);
    for (const node of objects) node.releaseBindings();
    rows.push(row);
  }
  renderer.clearCanvas(frame);
  const error = await device.popErrorScope();
  check(!error, error?.message);
  return { rows, rotation: rotation?.encode(), images: sheets.map(sheet => sheet.encode()) };
};
