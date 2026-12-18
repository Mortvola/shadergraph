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
