export const extraPasses = ['Decals', 'Unlit', 'Transparent', 'Bloom blur', 'Exposure meter', 'Final composite'];
export const roomModes = ['plain', 'base', 'noPointFilter', 'noDirect', 'half', 'repeat'];

export function lightingOrder(modes, block) {
  const shift = Math.floor(block / 2) * 2;
  const order = modes.slice(shift).concat(modes.slice(0, shift));
  return block % 2 ? order.reverse() : order;
}

export const arenaModes = [
  'plain', 'base', 'single', 'narrow', 'legacy', 'mixed', 'unshadowed', 'noBloom', 'noParticles', 'repeat',
];
export const arenaOptions = mode => ({
  angle: mode === 'narrow' ? 18 : 110,
  legacy: mode === 'legacy', mixed: mode === 'mixed', unshadowed: mode === 'unshadowed',
});
