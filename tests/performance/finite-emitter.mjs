import { deferredCombineShader, lightLoops } from '../../src/Renderer/shaders/deferredCombine';
import { check } from '../inspector/input.mjs';

export const radius = 13 * 0.0254 / 2;
export const modes = ['point', 'sphere', 'disk8', 'disk32'];

// The comparison rig has one physical point. Leave both Legacy spill sources
// and the shipping point control untouched. All candidates reuse center visibility.
export function emitter(mode, pbr) {
  const call = (l, weight) => pbr ? `directLight(surface, viewDir, normal, ${l}, color, ${weight})`
    : `blinnPhong(viewDir, normal, ${l}, color, ${weight})`;
  const signature = `fn emitter${pbr ? 'Pbr' : 'Lit'}(${pbr ? 'surface: Surface,' : ''}
    viewDir: vec3f, normal: vec3f, center: vec3f, color: vec3f, axis: vec3f, tangent: vec3f) -> Lighting`;
  if (mode === 'point') return `${signature} {
    return ${call('normalize(center)', 'inverseSquare(length(center), 0.0025)')};
  }`;
  if (mode === 'sphere') return `${signature} {
    let r2 = ${radius ** 2};
    let weight = inverseSquare(length(center), r2);
    let l = normalize(center);
    // Projected disk approximation. Add the squared half-angle width to
    // each GGX lobe, preserving the normalized distribution and center cosine.
    let width = 0.25 * r2 * weight;
    ${pbr ? `var s = surface;
    s.alpha2 = min(1.0, s.alpha2 + width);
    s.coatAlpha2 = min(1.0, s.coatAlpha2 + width);
    return directLight(s, viewDir, normal, l, color, weight);` : `return ${call('l', 'weight')};`}
  }`;

  const count = Number(mode.slice(4));
  // Equal-area radial strata, antipodal pairs. Two Lambertian sides each
  // receive half the flux, so the ratio to point candela is 2 |cos(theta)|.
  const samples = Array.from({ length: count / 2 }, (_, i) => {
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    const r = radius * Math.sqrt((2 * i + 1) / count);
    const x = r * Math.cos(angle), y = r * Math.sin(angle);
    return `vec2f(${x}, ${y}), vec2f(${-x}, ${-y})`;
  });
  return `${signature} {
    let offsets = array(${samples.join(',\n')});
    let other = cross(axis, tangent);
    var result: Lighting;
    for (var j = 0u; j < ${count}u; j++) {
      let delta = center + tangent * offsets[j].x + other * offsets[j].y;
      let inv = inverseSqrt(max(dot(delta, delta), 1e-8));
      let l = delta * inv;
      let weight = (2.0 / ${count}.0) * abs(dot(axis, l)) * inv * inv;
      let term = ${call('l', 'weight')};
      result.diffuse += term.diffuse;
      result.specular += term.specular;
    }
    return result;
  }`;
}

export function candidate(mode, tilted = false) {
  let code = deferredCombineShader(true);
  for (const pbr of [false, true]) {
    const loops = lightLoops(pbr);
    const marker = 'let lightDirection = normalize(-offset);';
    check(code.includes(loops) && loops.includes(marker), 'Point light loop changed');
    // Evaluate area samples before the center horizon test. A visible rim
    // can still illuminate a surface when the center has just disappeared.
    code = code.replace(loops, loops.replace(marker, `
    if (pointLight.radiusSquared > 0.0) {
      var visibility = 1.0;
      if (pointLight.shadowSlot >= 0) {
        visibility = pointVisibility(offset, normal, length(offset), pointLight.shadowSlot, pointLight.shadowDistance);
      }
      let axis = (transpose(inverseViewMatrix) * vec4f(${tilted ? '0, 0, 1' : '0, 1, 0'}, 0)).xyz;
      let tangent = (transpose(inverseViewMatrix) * vec4f(1, 0, 0, 0)).xyz;
      let term = emitter${pbr ? 'Pbr(surface, ' : 'Lit('}viewDir, normal, -offset,
        pointLight.color.rgb * visibility, axis, tangent);
      lighting.diffuse += term.diffuse;
      lighting.specular += term.specular;
      continue;
    }
    ${marker}`));
    code += emitter(mode, pbr);
  }
  return code;
}
