import { makeShaderDataDefinitions, makeStructuredView } from 'webgpu-utils';
import { lights } from './shaders/lights';

const definition = makeShaderDataDefinitions(lights).structs.Lights;

// Compare the final GPU representation, including view-space transforms and
// shadow slots. Every view owns its staging data and last successful upload.
export default class LightBuffer {
  readonly structure = makeStructuredView(definition);
  private readonly words = new Uint32Array(this.structure.arrayBuffer);
  private readonly previous = new Uint32Array(this.words.length);
  private target?: GPUBuffer;

  upload(queue: GPUQueue, target: GPUBuffer) {
    const { words, previous } = this;
    if (target === this.target) {
      let i = 0;
      while (i < words.length && words[i] === previous[i]) i++;
      if (i === words.length) return;
    }
    queue.writeBuffer(target, 0, this.structure.arrayBuffer);
    previous.set(words);
    this.target = target;
  }
}
