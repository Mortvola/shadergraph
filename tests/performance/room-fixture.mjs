/* global document, performance, setTimeout */
import Playback from '../../src/Animation/Playback';
import Project from '../../src/Project/Types/Project';
import { store } from '../../src/State/store';
import Renderer from '../../src/Renderer/Renderer';
import { check } from '../inspector/input.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
export const drawable = n => n.meshDrawable ?? n.cubeDrawable;
export const names = ['Reference Photo', 'Reference Photo 2', 'Reference Photo 3'];

export async function room(renderer, projectId, sceneId, placements = 1159) {
  const project = store.project = new Project();
  await project.open(projectId);
  const scene = await project.getAllItemsOfType('scene').find(x => x.itemId === sceneId)?.getItem();
  check(scene?.defaultCameraNode?.sceneObject.name.get() === names[0], 'Expected the saved Reference Photo view');
  renderer.playback = new Playback(scene.root, project.clips);
  renderer.viewMode = 'output';
  scene.renderScene();
  const nodes = [];
  const cameras = new Map();
  function visit(node) {
    if (node.meshRuntime || node.cubeRuntime) nodes.push(node);
    if (node.cameraRuntime) cameras.set(node.sceneObject.name.get(), node);
    node.children.forEach(visit);
  }
  visit(scene.root);
  check(nodes.length === placements && names.every(name => cameras.has(name)), 'Expected the refined Geometry Study');
  const saved = { defaultCamera: scene.defaultCamera, defaultCameraRevision: scene.defaultCameraRevision };
  return {
    scene, nodes,
    cameras: names.map(name => {
      const { cameraRuntime, transformRuntime } = cameras.get(name);
      return { name, fieldOfView: cameraRuntime.fieldOfView,
        translate: transformRuntime.position, rotate: transformRuntime.rotation };
    }),
    select(name) {
      const node = cameras.get(name);
      // Rebind only in this isolated browser. setDefaultCamera would enqueue a save.
      scene.bindDefaultCamera({ ...saved, defaultCamera: { ...saved.defaultCamera, nodeId: node.id } });
      check(scene.defaultCameraNode === node, 'Missing ' + name);
    },
    dispose() {
      scene.bindDefaultCamera(saved);
      project.releaseScenes(scene);
    },
  };
}

export async function createViewport() {
  const renderer = store.mainView = await Renderer.create();
  renderer.scene.removeNode(renderer.floor);
  const canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 1050;
  renderer.setCanvas(canvas);
  renderer.setViewportPixelSize(canvas.width, canvas.height, 4 / 3);
  return { renderer, canvas };
}

export async function waitForMeshes(nodes, start) {
  while (nodes.some(n => n.meshLoading || !drawable(n))) {
    check(!nodes[0].scene.treeError && performance.now() - start < 30000,
      nodes[0].scene.treeError || 'Scene load timed out');
    await wait(5);
  }
}

// Use a temporary pose so sampled float32 positions never replace the saved pose.
export async function captureRoomMotion(study, index, key, draw) {
  const pose = study.scene.defaultCameraNode.transformRuntime.beginPosePreview();
  check(pose, 'Camera already has a preview');
  const { translate: [x, y, z], rotate } = study.cameras[index];
  try {
    for (const step of [-3, -2, -1, 1, 2, 3]) {
      check(pose.update([x + step * 0.06, y, z], rotate), 'Lost camera preview');
      await draw(key + '_' + step);
    }
  } finally {
    pose.release();
  }
}
