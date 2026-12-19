import type { NodeType } from '../Renderer/ShaderBuilder/GraphDescriptor';

type FunctionalNodeType = Exclude<NodeType, 'property' | 'value' | 'uv' | 'time' | 'display'>;

const descriptions: Record<FunctionalNodeType, string> = {
  Add: 'Adds A and B.',
  Subtract: 'Subtracts B from A.',
  Multiply: 'Multiplies A by B. With vectors, it multiplies matching components.',
  Divide: 'Divides A by B. With vectors, it divides matching components.',
  Power: 'Raises A to the power B. For example, A = 3 and B = 2 give 9.',
  Inverse: 'Returns the reciprocal of Value, or 1 / Value.',
  Lerp: 'Blends from A to B using T. At 0 the result is A, at 1 it is B, and values outside that range extrapolate.',
  Max: 'Returns the larger of A and B. With vectors, it compares matching components.',
  Min: 'Returns the smaller of A and B. With vectors, it compares matching components.',
  Clamp: 'Limits A to the range from B to C, where B is the lower bound and C is the upper bound.',
  Distance: 'Returns the straight-line distance between A and B.',
  Fraction: 'Wraps each component into the range 0 inclusive to 1 exclusive. For example, 2.75 and −0.25 both give 0.75.',
  FWidth: 'Estimates how much the input changes across one screen pixel. Use it to soften edges in procedural shapes or masks.',
  Step: 'Uses A as a threshold. Returns 0 when B is below A and 1 when B reaches or exceeds it.',
  NormalMap: 'Decode Linear Data RGB into a tangent-space normal for PBR Display. '
    + 'Strength ranges from 0 to 2. Set invertGreen to 1 for DirectX maps.',
  SampleTexture: 'Samples a 2D texture at the supplied UV coordinates. Outputs RGBA, RGB, and individual channels. '
    + 'Choose sRGB Color for encoded color, Linear Data for raw channels, or Legacy for existing graphs. '
    + 'Settings also control filtering and addressing.',
  TextureSize: 'Returns the texture’s width and height in pixels.',
  UV: 'Outputs the mesh’s two-component texture coordinates. Connect it to a texture sampler or use it to position a procedural pattern.',
  TileAndScroll: 'Multiplies the UV coordinates by tile, then adds scroll. Use it to scale or move a texture or pattern.',
  Twirl: 'Rotates UV coordinates around (0.5, 0.5). The rotation increases with distance from the center and is scaled by strength. The offset shifts the resulting coordinates.',
  Voronoi: 'Returns the distance to the nearest generated point in a cell pattern. Higher density fits more cells into the same UV area.',
  Time: 'Outputs the current shader time in seconds. Use it to animate coordinates or other values.',
  Combine: 'Packs four scalar inputs, r, g, b, and a, into a single four-component output.',
  Split: 'Separates a four-component input into individual r, g, b, and a outputs.',
  VertexColor: 'Outputs the mesh’s interpolated vertex color as RGBA. Use it to tint a material or read masks stored in vertex color channels.',
  PhongShading: 'Currently passes through the input color and exposes its individual RGBA channels. The node itself applies no lighting.',
  Display: 'Choose Unlit, Blinn–Phong or PBR in settings. Color becomes Base Color for PBR. Metallic, '
    + 'Roughness, Occlusion, Clear Coat and Coat Roughness range from 0 to 1. '
    + 'Clear Coat controls coverage. Coat Roughness softens the second highlight. '
    + 'Occlusion is stored for indirect lighting. '
    + 'Switching models preserves hidden connections. A connected Alpha overrides '
    + 'the color alpha for legacy models.',
};

export function getNodeDescription(type: NodeType): string | undefined {
  switch (type) {
    case 'property':
    case 'value':
      return undefined;
    case 'uv':
      return descriptions.UV;
    case 'time':
      return descriptions.Time;
    case 'display':
      return descriptions.Display;
    default:
      return descriptions[type];
  }
}
