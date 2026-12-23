import { readFileSync } from 'node:fs';
import { runExperiments } from './run-calibration-experiments.mjs';

// Keep the editor bundle and the sustained timing run free of diagnostic hooks.
function instrument(code, id) {
  if (id.endsWith('/Scene/SceneIndirectRuntime.ts')) return code
    .replace('const snapshot =', 'window.markStage(\'layout\'); const snapshot =')
    .replace('const bake = await bakeIndirect', 'window.markStage(\'capture\'); const bake = await bakeIndirect')
    .replace('const saved = await encodeBake', 'window.markStage(\'visibility\'); const saved = await encodeBake')
    .replace('current, save: async () => {', 'current, save: async () => { window.markStage(\'prepare\');')
    .replace('signal,saved,current);', 'signal,saved,current); window.markStage(\'write\');')
    .replace('const ok = await this.renderer.setIndirectLighting(input.root,bake,true,{\n        current,',
      'window.markStage(\'encode\'); window.studyBake = { bake, snapshot, saved }; $&');
  if (id.endsWith('/Indirect/Bake.ts')) {
    // Replay only the selected charts after timing. Reuse production barycentrics.
    const raster = code.slice(code.indexOf('function* raster'), code.indexOf('function reduce'))
      .replace('function* raster', 'window.replayChart = function*')
      .replace('const rgb = irradiance(scene, p, n, samples, bounces);', 'const rgb = p;')
      .replace('page.set(rgb, target);', 'window.visitTexel(target, p, n);');
    return code.replace('if (atlas.mapped) {', 'window.markStage(\'pack\'); if (atlas.mapped) {')
      .replace('if (field) for (let i = 0; i < field.count;', 'window.markStage(\'atlas\'); $&')
      .replace('if (field) for (let i = 0; i < cells;', 'window.markStage(\'probes\'); $&') + '\n' + raster;
  }
  if (id.endsWith('/Indirect/Transport.ts')) {
    const trace = code.slice(code.indexOf('export function irradiance'), code.indexOf('// First-order'))
      .replace('export function irradiance', 'window.traceRays = function')
      .replace('for (let k = 0; k < 3; k++) result[k] += rgb[k]/samples;', 'window.visitRay(rgb); $&');
    return code + '\n' + trace;
  }
  if (id.endsWith('/Indirect/Receivers.ts')) return code.replace('code: receiverShader',
    'code: window.inspectShader ? window.inspectShader(receiverShader) : receiverShader');
}
// Read the TypeScript before Babel reformats the instrumented statements.
function load(id) {
  if (!/\/(Scene\/SceneIndirectRuntime|Indirect\/(Bake|Transport|Receivers))\.ts$/.test(id)) return;
  const source = instrument(readFileSync(id,'utf8'),id);
  const hooks = id.endsWith('/SceneIndirectRuntime.ts')
    ? ['studyBake','layout','capture','visibility','prepare','write']
    : id.endsWith('/Bake.ts') ? ['replayChart','visitTexel','pack','atlas','probes']
      : id.endsWith('/Transport.ts') ? ['traceRays','visitRay'] : ['inspectShader'];
  for (const hook of hooks) {
    if (!source.includes('window.'+hook) && !source.includes(`window.markStage('${hook}')`)) {
      throw new Error('Missing audit hook '+hook);
    }
  }
  return source;
}
await runExperiments('tests/performance/full-audit.mjs', { audit: 'window.fullAudit()' },
  () => [{ name: 'inspect-bake', enforce: 'pre', load }], { timeoutMs: 600000 });
