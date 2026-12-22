/* global window, document, performance, fetch, File, AbortController, setTimeout, crypto */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { runInAction } from 'mobx';
import { useCameraReference } from '../../src/Scene/CameraReference';
import { captureOutput, differences } from '../../src/Scene/OutputCapture';
import { capturePresetLight } from '../../src/Scene/PresetTargets';
import { referenceFor } from '../../src/Scene/SceneObjectReference';
import { check, settle, type } from '../inspector/input.mjs';
import { checkFrame, loadPhoto } from '../inspector/cameraReference.mjs';
import { time } from './receiver-study.mjs';
import './indirect-review.mjs';

const elapsed = start => +(performance.now() - start).toFixed(2);
const photos = [6756,6757,6763];

function Reference({ scene }) {
  const reference = useCameraReference(scene.root,scene.defaultCameraNode);
  return <>{reference?.controls}<div className="canvas-wrapper" style={{ position: 'relative',
    '--frame-top': '0px', '--frame-left': '0px', '--frame-width': '1400px', '--frame-height': '1050px',
  }}>{reference?.overlay}</div></>;
}

async function capture({ renderer, study, draw }) {
  // The fixture submits frames manually, including the stabilization frames.
  const start = performance.now();
  let result, error;
  captureOutput(renderer,study.scene.root,1,new AbortController().signal)
    .then(value => { result = value; }, reason => { error = reason; });
  while (!result && !error) {
    await draw();
    await new Promise(resolve => setTimeout(resolve,1));
  }
  if (error) throw error;
  const captureMs = elapsed(start);
  const digest = await crypto.subtle.digest('SHA-256',await result.image.arrayBuffer());
  const hash = Array.from(new Uint8Array(digest),v => v.toString(16).padStart(2,'0')).join('');
  return { captureMs, hash, metadata: result.metadata };
}

async function overlay(room, photo) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const canvas = room.renderer.context.canvas;
  const file = new File([await (await fetch('/api/review/'+photo)).blob()],photo+'.jpg',{ type: 'image/jpeg' });
  try {
    const start = performance.now();
    root.render(<Reference scene={room.study.scene} />);
    await settle();
    host.querySelector('.canvas-wrapper').prepend(canvas);
    const image = await loadPhoto(host,file);
    const loadMs = elapsed(start);
    checkFrame(host);
    const slide = performance.now();
    type(host.querySelector('[aria-label="Reference opacity"]'),'100');
    await settle();
    check(image.parentElement.style.opacity === '1','Opacity');
    const sliderMs = elapsed(slide);
    return { photo, loadMs, sliderMs, ...await capture(room) };
  } finally {
    document.body.append(canvas);
    root.unmount();
    host.remove();
  }
}

async function presets({ study: { scene }, draw }, original, reverse) {
  const previous = scene.presetState;
  const preview = scene.lightingPreview;
  const nodes = ['Adjoining room above partition','Adjoining room through passage'].map(name =>
    scene.root.children.find(n => n.sceneObject.name.get() === name));
  const lightingPresets = ['Fixture','Night'].map((id,i) => ({ id, name: id, version: 1,
    lights: nodes.map((n,j) => capturePresetLight(n,referenceFor(scene.root,n),String(j),!!i)) }));
  const times = {};
  try {
    runInAction(() => { scene.presetState = { lightingPresets, lightingPresetsRevision: 1 }; });
    for (const id of reverse ? ['Night','Fixture'] : ['Fixture','Night','Fixture']) {
      const start = performance.now();
      check(preview.start(id),preview.blocked || 'Preview failed');
      await draw();
      (times[id] ??= []).push(elapsed(start));
      check((original === await draw(true)) === (id === 'Night'),'Unexpected preset output');
    }
    const start = performance.now();
    preview.exit();
    await draw();
    times.restore = elapsed(start);
    check(original === await draw(true),'Preset restore failed');
    return times;
  } finally {
    preview.exit();
    runInAction(() => { scene.presetState = previous; });
  }
}

window.workflowReview = async reverse => {
  const start = performance.now();
  const pairs = [], cameraMotion = {};
  let firstMs;
  const trial = await window.indirectReview(reverse,false,async (room,i,mode,original) => {
    firstMs ??= elapsed(start);
    const { scene } = room.study;
    const history = () => [scene.editRevision,scene.sceneUndo.length,scene.sceneRedo.length].join();
    const before = history();
    const pair = pairs[i] ??= { name: room.study.cameras[i].name };
    if (mode === 'direct') pair.presets = await presets(room,original,reverse);
    const sample = await overlay(room,photos[i]);
    if (mode === 'direct') {
      pair.direct = sample;
    } else {
      const diff = differences(pair.direct.metadata,sample.metadata);
      check(!diff.mismatches.length && diff.changes.join() === 'bake',JSON.stringify(diff));
      pair.baked = { hash: sample.hash, captureMs: sample.captureMs, bake: sample.metadata.bake };
    }
    if (i === 2) {
      const bare = await capture(room);
      check(bare.hash === sample.hash,'Overlay entered PNG');
      cameraMotion[mode] = await time(room,scene.defaultCameraNode.transformRuntime,true);
    }
    check(before === history() && original === await room.draw(true),'Review changed the scene');
  });
  return { ...trial, firstMs, pairs, cameraMotion };
};
