import assert from 'node:assert/strict';
import { runExperiments } from './run-calibration-experiments.mjs';

// Instrument only the temporary test bundle. RGB remains the production result
// in the measured runs. Alpha distinguishes legacy, PBR and valid PBR receivers.
function diagnostic(mode) {
  if (mode === 'textures') return [];
  return [{
    name: 'shade-diagnostics', enforce: 'pre',
    transform(source,id) {
      if (!id.endsWith('/shaders/deferredCombine.ts')) return;
      const output = 'return vec4f(albedo, 1.0);';
      assert(source.includes(output));
      if (mode === 'grayLit' || mode === 'grayPbr') {
        // Match the R8.0 center card at the same positions and surface normals.
        const normal = 'select(normalize(normalSample), unpackNormal(packed.xy), isPbr)';
        const shade = mode === 'grayLit'
          ? 'legacyRadiance(lighting(vec3f(0.46135613),position.xyz,N))'
          : 'shadePbr(pbrSurface(vec3f(0.18),0.,1.),position.xyz,N${indirectEnabled ? ", 1., vec2f(1.)" : ""})';
        return source.replace(output,`let N = ${normal}; return vec4f(${shade}, 1.0);`);
      }
      return source.replace(output,
        'return vec4f(albedo, select(1.,2.,isPbr)${baked ? " + select(0.,1.,isPbr && baked.a > 0.)" : ""});');
    },
  }];
}

const experiments = { textures: 'window.shadeTextures()' };
for (const finish of ['original','grayLit','grayPbr','neutral']) experiments[finish] = 'window.shade("'+finish+'")';
await runExperiments('tests/performance/shade.mjs',experiments,diagnostic);
