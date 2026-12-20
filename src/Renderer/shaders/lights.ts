export const maxDirectionalLights = 4;
export const maxPointLights = 16;
export const maxSpotLights = 16;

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
  radiusSquared: f32, // zero for legacy falloff
}

struct SpotLight {
  position: vec4f,
  directionToLight: vec4f,
  color: vec4f,
  range: f32,
  innerCosine: f32,
  outerCosine: f32,
  radiusSquared: f32, // zero for legacy falloff
}

struct Lights {
  numDirectional: u32,
  shadowDirectionalIndex: i32,
  directional: array<DirectionalLight, ${maxDirectionalLights}>,
  numPointLights: u32,
  pointLights: array<PointLight, ${maxPointLights}>,
  numSpotLights: u32,
  shadowSpotIndex: i32,
  spotLights: array<SpotLight, ${maxSpotLights}>,
}
`
