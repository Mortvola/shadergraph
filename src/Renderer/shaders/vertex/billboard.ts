import { getVertexOut } from './vertexOut';

export const getBillboardVertex = (lit: boolean) => /*wgsl*/`
  ${getVertexOut(lit)}

  @vertex
  fn vs(
    @builtin(instance_index) instanceIndex: u32,
    @builtin(vertex_index) vertexIndex : u32,
  ) -> VertexOut
  {
    let verts = array(
      vec4f(-0.5, 0.5, 0, 1),
      vec4f(-0.5, -0.5, 0, 1),
      vec4f(0.5, 0.5, 0, 1),
      vec4f(0.5, 0.5, 0, 1),
      vec4f(-0.5, -0.5, 0, 1),
      vec4f(0.5, -0.5, 0, 1),
    );

    let texcoords = array(
      vec2f(0.0, 1.0),
      vec2f(0.0, 0.0),
      vec2f(1.0, 1.0),
      vec2f(1.0, 1.0),
      vec2f(0.0, 0.0),
      vec2f(1.0, 0.0),
    );

    var output : VertexOut;

    let modelView = viewMatrix * modelMatrix[instanceIndex];
    let pos = modelView * verts[vertexIndex];
    output.position = projectionMatrix * pos;
    ${lit ? `
      // The quad lies in local XY. Its transformed edges also handle
      // non-uniform scale and a rotated emitter.
      output.normal = vec4f(normalize(cross(modelView[0].xyz, modelView[1].xyz)), 0);
      output.fragPos = pos;
      output.id = instanceInfo[instanceIndex].id;
    ` : ''}

    output.color = instanceInfo[instanceIndex].color;
    output.texcoord = texcoords[vertexIndex];
    return output;
  }
`
