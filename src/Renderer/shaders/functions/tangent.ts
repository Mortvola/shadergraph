// Transform a local Mikk frame into the space of the supplied inverse-transpose normal.
// The sign applies to cross(normal, tangent). A reflection reverses it once per instance.
export const transformTangent = /*wgsl*/`
fn transformTangent(frame: vec4f, linear: mat3x3f, normal: vec3f) -> vec4f {
  let direction = linear * frame.xyz;
  let projected = direction - normal * dot(normal, direction);
  let length2 = dot(projected, projected);
  let det = determinant(linear);
  if (!(length2 > 0.0 && length2 < 3.402823e38 && abs(det) > 0.0 && abs(frame.w) == 1.0)) {
    return vec4f(0.0);
  }
  return vec4f(projected * inverseSqrt(length2), frame.w * sign(det));
}
`;

export const decodeNormalMap = /*wgsl*/`
fn decodeNormalMap(rgb: vec3f, strength: f32, invertGreen: f32) -> vec3f {
  let flatNormal = vec3f(0, 0, 1);
  if (strength <= 0.0) { return flatNormal; }
  let v = rgb * 2.0 - 1.0;
  // Both 127 and 128 encode neutral components in eight-bit textures.
  let xy = select(v.xy, vec2f(0), abs(v.xy) <= vec2f(0.00393));
  let scaled = vec3f(xy * vec2f(1, select(1.0, -1.0, invertGreen >= 0.5)) * min(strength, 2.0), v.z);
  if (dot(scaled, scaled) < 1e-8) { return flatNormal; }
  return normalize(scaled);
}
`;

export const mappedNormal = /*wgsl*/`
fn mappedNormal(normal: vec3f, frame: vec4f, local: vec3f) -> vec3f {
  if (abs(frame.w) < 0.999 || (all(local.xy == vec2f(0)) && local.z >= 0.0)) { return normal; }
  let n = normalize(normal);
  let projected = frame.xyz - n * dot(n, frame.xyz);
  if (dot(projected, projected) < 1e-8) { return normal; }
  let t = normalize(projected);
  let b = cross(n, t) * sign(frame.w);
  return t * local.x + b * local.y + n * local.z;
}
`;
