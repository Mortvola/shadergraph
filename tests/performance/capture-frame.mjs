/* global AbortController, setTimeout */
import { captureOutput } from '../../src/Scene/OutputCapture';

export async function captureFrame({ renderer, study, draw }) {
  // The fixture submits frames manually, including the stabilization frames.
  let result, error;
  captureOutput(renderer,study.scene.root,1,new AbortController().signal)
    .then(value => { result = value; }, reason => { error = reason; });
  while (!result && !error) {
    await draw();
    await new Promise(resolve => setTimeout(resolve,1));
  }
  if (error) throw error;
  return result;
}
