import assert from 'node:assert/strict';

// Vite-only hooks. Keep all changes to the deferred pipeline in the isolated
// experiment. Its single linear capture variant is reserved for the mirror.
function patch(source, match, replacement) {
  assert.equal(source.split(match).length, 2, 'Expected unique renderer hook ' + match);
  return source.replace(match, replacement);
}

export const planarBuild = {
  name: 'planar-study',
  enforce: 'pre',
  transform(code, id) {
    if (id.endsWith('/Renderer/RenderPasses/RenderPass.ts')) return code + '\nexport { drawInstances };';
    if (id.endsWith('/Renderer/Renderer.ts')) {
      code = patch(code, 'const needsCoatDecoder = this.deferredRenderPass!', `
        this.planar?.geometry(view, commandEncoder, shadowDirection, timedFrame);
        const needsCoatDecoder = this.deferredRenderPass!`);
      return patch(code, 'const bloomView = this.bloomPass?', `
        this.planar?.composite(commandEncoder, timedFrame);
        const bloomView = this.bloomPass?`);
    }
    if (id.endsWith('/Renderer/shaders/deferredCombine.ts')) {
      code = patch(code, /\/\/ Cube layers[^]*?input\.texcoord\.x;/, 'let vertexOut = input;');
      return patch(code, 'let ray = environmentDirection(vec3f(ndc, -1));', `
        let slope = (ndc + projectionMatrix[2].xy) / vec2f(projectionMatrix[0][0], projectionMatrix[1][1]);
        let ray = environmentDirection(vec3f(select(slope, vec2f(0), projectionMatrix[3][3] == 1.0), -1));`);
    }
  },
};
