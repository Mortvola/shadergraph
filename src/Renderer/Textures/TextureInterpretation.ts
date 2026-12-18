// Interpretation belongs to a sample binding. An image may supply multiple bindings.
export type TextureInterpretation = 'legacy' | 'srgb' | 'linear';

export function textureInterpretation(value: unknown): TextureInterpretation {
  return value === 'srgb' || value === 'linear' ? value : 'legacy';
}

// Legacy and linear reads share a view format, but legacy keeps the old image upload path.
export function textureViewFormat(interpretation: TextureInterpretation) {
  return interpretation === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
}

export const ormChannels = {
  occlusion: 'r',
  roughness: 'g',
  metallic: 'b',
} as const;

export const standardPbrMaps = {
  baseColor: { interpretation: 'srgb', channels: 'rgb' },
  normal: { interpretation: 'linear', channels: 'rgb' },
  metallic: { interpretation: 'linear', channels: 'r' },
  roughness: { interpretation: 'linear', channels: 'r' },
  occlusion: { interpretation: 'linear', channels: 'r' },
  orm: { interpretation: 'linear', channels: ormChannels },
} as const satisfies Record<string, {
  interpretation: Exclude<TextureInterpretation, 'legacy'>,
  channels: 'r' | 'rgb' | typeof ormChannels,
}>;
