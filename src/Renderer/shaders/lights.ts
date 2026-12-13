export const maxDirectionalLights = 4;
export const maxPointLights = 16;

export const lights = /*wgsl*/`
struct DirectionalLight {
  direction: vec4f,
  color: vec4f,
}

struct PointLight {
  position: vec4f,
  color: vec4f,
  attConstant: f32,
  attLinear: f32,
  attQuadratic: f32,
  shadowSlot: i32,
  shadowDistance: f32,
}

struct Lights {
  numDirectional: u32,
  shadowDirectionalIndex: i32,
  directional: array<DirectionalLight, ${maxDirectionalLights}>,
  numPointLights: u32,
  pointLights: array<PointLight, ${maxPointLights}>,
}
`
