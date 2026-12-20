import assert from 'node:assert/strict';

// Instrument only this isolated build. Keep the production shader, pass and viewport untouched.
function replace(code, target, replacement) {
  assert.equal(code.split(target).length, 2, 'Expected one occurrence of ' + target);
  return code.replace(target, replacement);
}
export const probeTiming = {
  name: 'reflection-probe-study', enforce: 'pre',
  transform(code, id) {
    if (id.endsWith('/Renderer/ProbeCapture.ts')) {
      code = replace(code, 'const [pipeline, brdf, variants] = await', `
        const prep = performance.now();
        const [pipeline, brdf, variants] = await`);
      code = replace(code, 'const binding = await checked(device,', `
        window.probeTimes.pipelineWait = performance.now() - prep;
        const binding = await checked(device,`);
      code = replace(code, 'await combine.prepareCapture(!!binding);', `
        const start = performance.now();
        await combine.prepareCapture(!!binding);
        window.probeTimes.prepare = performance.now() - start;`);
      code = replace(code, 'const up = axis', 'const host = performance.now(); const up = axis');
      // Insert a fence only in this build to separate capture from GGX timing.
      code = replace(code, /return\s*\{\s*cube,\s*combine\s*\};/, `
        window.probeTimes.submitted = performance.now();
        await device.queue.onSubmittedWorkDone();
        window.probeTimes.captured = performance.now();
        return { cube, combine };`);
      return replace(code, 'geometry.discardPending();', `
        window.probeTimes.faces.push(performance.now() - host);
        geometry.discardPending();`);
    }
  },
};

// Wrap the production decoder only in the in-memory browser bundle.
export const timeDecode = {
  name: 'measure-environment-decode',
  enforce: 'pre',
  resolveId(id, importer) {
    if (id === './Radiance' && importer?.endsWith('/Environment/EnvironmentSource.ts')) return '\0timed-decoder';
  },
  load(id) {
    if (id !== '\0timed-decoder') return;
    return `
      import { decodeRadiance as decodeSource } from '/src/Environment/Radiance.ts';
      export { radianceLimits } from '/src/Environment/Radiance.ts';
      export function decodeRadiance(bytes) {
        const start = performance.now();
        const result = decodeSource(bytes);
        window.recordDecode(start, performance.now(), result.pixels.byteLength);
        return result;
      }`;
  },
};
