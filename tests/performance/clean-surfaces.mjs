/* global document, window, Response */
// World geometry and texture bindings are unchanged. Replace the payloads of
// the piano/window walls, hall plaster and both carpets only in the clean run.
const textures = [658, 659, 711, 657, 712];

export async function cleanSurfaces(clean) {
  const fetch = window.fetch;
  const replaced = new Set();
  if (clean) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 16;
    const ctx = tile.getContext('2d');
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 16, 16);
    const gray = await new Promise(resolve => tile.toBlob(resolve));
    window.fetch = (url, options) => {
      const id = Number(/^\/api\/textures\/(\d+)\/file$/.exec(url)?.[1]);
      if (!textures.includes(id)) return fetch(url, options);
      replaced.add(id);
      return Promise.resolve(new Response(gray, { headers: { 'Content-Type': 'image/png' } }));
    };
  }
  return { replaced, expected: clean ? textures.length : 0, restore() { window.fetch = fetch; } };
}
