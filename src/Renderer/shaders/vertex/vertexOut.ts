export const getVertexOut = (lit: boolean, instanceId = lit) => /*wgsl*/`
  struct VertexOut {
    @builtin(position) position : vec4f,
    @location(0) color : vec4f,
    @location(1) texcoord: vec2f,
    ${instanceId ? '@location(2) @interpolate(flat) id: f32,' : ''}
    ${lit ? '@location(3) fragPos: vec4f,\n@location(4) normal: vec4f,' : ''}
  }
`;

export const vertexOut = getVertexOut(false);
