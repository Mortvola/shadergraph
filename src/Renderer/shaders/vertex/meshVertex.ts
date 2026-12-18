import { transformTangent } from '../functions/tangent';
import { getVertexOut } from './vertexOut';

export const getMeshVertex = (lit: boolean, tangents = false) => (
  /*wgsl*/`
    struct Vertex {
      @location(0) position: vec4f,
      @location(1) normal: vec4f,
      @location(2) texcoord: vec2f,
      ${tangents ? '@location(3) tangent: vec4f,' : ''}
    }

    ${getVertexOut(lit, true, tangents)}
    ${tangents ? transformTangent : ''}

    @vertex
    fn vs(
      @builtin(instance_index) instanceIndex: u32,
      vert: Vertex,
    ) -> VertexOut
    {
      var output: VertexOut;

      output.position = projectionMatrix * viewMatrix * modelMatrix[instanceIndex] * vert.position;
      output.color = instanceInfo[instanceIndex].color;
      output.texcoord = vert.texcoord;
      output.id = instanceInfo[instanceIndex].id;

      ${lit
        ? `
          output.fragPos = viewMatrix * modelMatrix[instanceIndex] * vert.position;
          let worldNormal = (vert.normal * inverseModelMatrix[instanceIndex]).xyz;
          output.normal = viewMatrix * vec4f(normalize(worldNormal), 0.0);
        `
        : ''
      }

      ${tangents ? `
        let mv = viewMatrix * modelMatrix[instanceIndex];
        output.tangent = transformTangent(vert.tangent, mat3x3f(mv[0].xyz, mv[1].xyz, mv[2].xyz), output.normal.xyz);
      ` : ''}
      return output;
    }
  `
)
