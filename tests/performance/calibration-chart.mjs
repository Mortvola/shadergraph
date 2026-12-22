/* global window, document, performance, structuredClone */
import { gpu } from '../../src/Renderer/Gpu';
import { materialManager } from '../../src/Renderer/Materials/MaterialManager';
import MaterialItem from '../../src/Renderer/Materials/MaterialItem';
import { shaderManager } from '../../src/Renderer/shaders/ShaderManager';
import { standardPbr } from '../../src/Renderer/shaders/descriptors/StandardPbr';
import { litDescriptor } from '../../src/Renderer/shaders/descriptors/LitDescriptor';
import Scene from '../../src/Scene/Types/Scene';
import SceneNode from '../../src/Scene/Types/SceneNode';
import SceneObject from '../../src/Scene/Types/SceneObject';
import { lightingReference } from '../rendering/lighting-reference.mjs';
import { check } from '../inspector/input.mjs';
import { scenePixels } from './camera-review.mjs';
import { createViewport, waitForMeshes } from './room-fixture.mjs';
import { measure } from './calibration-metrics.mjs';

function material(id, gray, pbr) {
  const name = (pbr ? 'PBR ' : 'Lit ')+gray;
  const properties = [];
  if (pbr) {
    properties.push({ name: 'baseColor', propertyId: 'baseColor', builtin: false,
      value: { dataType: 'color', value: [gray,gray,gray,1] } },
    { name: 'roughness', propertyId: 'roughness', builtin: false, value: { dataType: 'float', value: 1 } });
  } else {
    // Lit graph inputs are display-referred. Match the neutral linear reflectance at input.
    const v = 1.055*gray**(1/2.4)-0.055;
    const descriptor = structuredClone(litDescriptor);
    descriptor.graphDescriptor.fragment.nodes[0].portValues[0].value = [v,v,v,1];
    shaderManager.shaders.set(id,{ id, descriptor });
  }
  materialManager.materialItems.set(id,new MaterialItem(materialManager,
    { id, name, shaderId: pbr ? standardPbr.id : id, properties }));
  return id;
}

window.chart = async (temperature = false, cameraTrial) => {
  const { renderer, canvas } = await createViewport();
  const { device } = gpu;
  device.pushErrorScope('validation');
  const copy = document.createElement('canvas');
  canvas.width = copy.width = 320;
  canvas.height = copy.height = 240;
  renderer.setViewportPixelSize(320,240,4/3);
  const ctx = copy.getContext('2d',{ colorSpace: 'display-p3', willReadFrequently: true });
  const scene = new Scene(1);
  const nodes = [];
  function add(name, components) {
    const id = nodes.length+1;
    const object = SceneObject.fromDescriptor({ name, id, components: Object.keys(components) },
      new Map(Object.entries(components)));
    const node = new SceneNode(id,scene.id,object,scene);
    nodes[0]?.addNode(node);
    nodes.push(node);
    return node;
  }
  const root = add('Calibration',{ Transform: {} });
  const eye = add('Camera',{ Transform: {}, Camera: { projection: 'Perspective', fieldOfView: 60,
    colorPipeline: 'Linear HDR', exposureMode: 'Manual', exposureEV: 0, whiteBalanceK: 6500,
    tint: 0, toneMapping: 'Reinhard Shoulder' } });
  const key = add('Point',{ Transform: { translate: [0,0,-2] }, Light: {
    lightingMode: 'Physical', lightType: 'point', luminousFlux: 400*Math.PI, sourceRadius: 0.05,
    useTemperature: false, color: [1,1,1,1], pointCastShadows: false,
  } });
  const ramp = [0.02,0.09,0.18,0.36,0.72];
  const cards = [];
  for (const pbr of [true,false]) for (const [i,gray] of ramp.entries()) {
    const id = 10+cards.length;
    const node = add('Card '+id,{ Transform: { translate: [(i-2)*0.4,0,-3.01], scale: [0.38,0.65,0.02] },
      Cube: { materialId: material(id,gray,pbr), castShadows: false } });
    cards.push({ node, pbr });
  }
  renderer.scene.addNode(root.renderNode);
  renderer.viewMode = 'output';
  renderer.playback = { outputCameraRuntime: eye.cameraRuntime, shaderTime: 0 };
  const samples = {};
  const read = async () => {
    renderer.scene.updateTransforms();
    await renderer.drawScene(0);
    ctx.drawImage(canvas,0,0);
    const image = ctx.getImageData(0,0,320,240,{ colorSpace: 'display-p3' });
    check(image.colorSpace === 'display-p3','Chart requires P3');
    const linear = await scenePixels({ renderer, device, copy });
    return ramp.map((gray,i) => measure(image.data,linear,320,
      [158+Math.round((i-2)*0.4*120/(3*Math.tan(Math.PI/6))),118,4,4]));
  };
  try {
    await waitForMeshes(cards.map(c => c.node),performance.now());
    for (const pbr of [true,false]) {
      for (const card of cards) card.node.renderNode.enabled = card.pbr === pbr;
      const results = samples[pbr ? 'pbr' : 'legacy'] = {};
      const tint = [1.5,1-0.5*(0.2126-0.0722)/0.7152,0.5,1];
      for (const [name,distance,angle] of [
        ...(cameraTrial ? [['exposure',1,0],['balance',1,0]] : []),
        ...(temperature ? [['warm',1,0],['balanced',1,0]] : []),
        ['dark',1,0], ['neutral',1,0], ['far',2,0], ['angled',1,60], ['exposed',1,0], ['tinted',1,0],
      ]) {
        const radians = angle*Math.PI/180;
        key.transformRuntime.setPosition(distance*Math.sin(radians),0,-3+distance*Math.cos(radians));
        const trial = name === 'exposure' || name === 'balance';
        key.lightRuntime.useTemperature = name === 'warm' || name === 'balanced' || trial;
        key.lightRuntime.temperatureK = 3000;
        eye.cameraRuntime.whiteBalanceK = trial ? (name === 'balance' ? cameraTrial.kelvin : 3000)
          : name === 'balanced' ? 3000 : 6500;
        key.lightRuntime.luminousFlux = name === 'dark' ? 0 : 400*Math.PI;
        key.lightRuntime.color = name === 'tinted' ? tint : [1,1,1,1];
        eye.cameraRuntime.exposureEV = trial ? cameraTrial.ev : name === 'exposed' ? 1 : 0;
        const first = await read();
        check(JSON.stringify(first) === JSON.stringify(await read()),'Chart repeat failed '+name);
        results[name] = first;
      }
    }
    return { ramp, samples, diffuseControl: await lightingReference(device) };
  } finally {
    renderer.playback = undefined;
    renderer.scene.removeNode(root.renderNode);
    for (const node of nodes.reverse()) node.releaseBindings();
    renderer.clearCanvas(canvas);
    await device.queue.onSubmittedWorkDone();
    const error = await device.popErrorScope();
    check(!error,error?.message);
  }
};
