export const getVertexOut = (lit: boolean, instanceId = lit, tangents = false) => /*wgsl*/`
  struct VertexOut {
    @builtin(position) position : vec4f,
    @location(0) color : vec4f,
    @location(1) texcoord: vec2f,
    ${instanceId ? '@location(2) @interpolate(flat) id: f32,' : ''}
    ${tangents ? '@location(5) tangent: vec4f,' : ''}
    ${lit ? '@location(3) fragPos: vec4f,\n@location(4) normal: vec4f,' : ''}
  }
`;

export const vertexOut = getVertexOut(false);
