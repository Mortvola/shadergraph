export function order(block) {
  const modes = ['plain', 'unassigned', 'static', 'assigned', 'refreshed', 'repeat'];
  const shift = Math.floor(block / 2) * 2;
  const rotated = modes.slice(shift).concat(modes.slice(0, shift));
  return block % 2 ? rotated.reverse() : rotated;
}
