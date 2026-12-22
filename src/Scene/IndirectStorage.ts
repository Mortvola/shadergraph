import type { IndirectBake } from '../Renderer/Indirect/Bake';
import { createField, subdivisions, type Grid } from '../Renderer/Indirect/Probes';
import { packLightmapAtlas } from '../Renderer/Drawables/LightmapAtlas';

export const qualities = {
  Preview: { samples: 2, probeSamples: 32, atlas: { density: 16 } },
  Full: { samples: 12, probeSamples: 128, atlas: { density: 32 } },
};
export type Quality = keyof typeof qualities;

// Persist only portable data. Rebuild chart streams from the matching scene
// geometry. Never structured-clone a live geometry, material or GPU resource.
const version = 1;
type Payload = {
  version: number;
  owner: string;
  inputs: string;
  inputRevision: string;
  quality: Quality;
  grid: Grid;
  skipped: number[];
  covered: number;
  levels: Float32Array[];
  coefficients: Float32Array<ArrayBuffer>;
  visibility: Uint32Array<ArrayBuffer>;
  valid: Uint8Array<ArrayBuffer>;
};
type RecordData = Payload & { checksum: string };

async function digest(bytes: ArrayBuffer) {
  const result = await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(result), v => v.toString(16).padStart(2,'0')).join('');
}

async function checksum(data: Payload) {
  const { owner, inputs, quality, grid, skipped, covered, levels, coefficients, visibility, valid } = data;
  const parts = await Promise.all([...levels,coefficients,visibility,valid].map(v => digest(v.buffer as ArrayBuffer)));
  const metadata = JSON.stringify([version,owner,inputs,data.inputRevision,quality,qualities[quality],grid,
    skipped,covered,parts]);
  return digest(new TextEncoder().encode(metadata).buffer as ArrayBuffer);
}

// A content revision survives reopening and becomes valid again on undo.
// Process-local material edit counters cannot be compared across sessions.
function revision(inputs: string) {
  return digest(new TextEncoder().encode(inputs).buffer as ArrayBuffer);
}

export async function encodeBake(owner: string, inputs: string, quality: Quality, bake: IndirectBake) {
  const { field, levels, visibility, covered, atlas } = bake;
  if (!field || bake.replacesEnvironmentDiffuse) throw new Error('Unsupported indirect bake');
  const { min, max, size, valid, data } = field;
  const skipped: number[] = [];
  let index = 0;
  for (const { bindings } of atlas.placements.values()) for (const binding of bindings) {
    if (binding.tile === 'tiny') skipped.push(index);
    index++;
  }
  const payload = { version, owner, inputs, inputRevision: await revision(inputs), quality,
    grid: { min,max,size }, skipped, covered,
    levels, coefficients: data, visibility, valid };
  return { ...payload, checksum: await checksum(payload) };
}

export async function decodeBake(owner: string, inputs: string, saved: RecordData,
  receivers: IndirectBake['receivers']): Promise<IndirectBake | undefined> {
  if (saved.version !== version) throw new Error('Incompatible bake version. Rebake or clear it.');
  if (saved.owner !== owner || !Object.hasOwn(qualities,saved.quality) || typeof saved.inputs !== 'string'
    || !Array.isArray(saved.skipped) || !Array.isArray(saved.levels) || saved.levels.length > 3
    || saved.inputRevision !== await revision(saved.inputs) || saved.checksum !== await checksum(saved)) {
    throw new Error('Damaged lighting data. Rebake or clear it.');
  }
  if (saved.inputs !== inputs) return;
  const { levels, visibility, covered, valid, coefficients, grid } = saved;
  const atlas = packLightmapAtlas(receivers,qualities[saved.quality].atlas);
  const field = createField(grid);
  const cells = grid.size.reduce((n,s) => n*(s-1),1);
  if (!(visibility instanceof Uint32Array) || visibility.length !== cells*subdivisions**3/4
    || !(coefficients instanceof Float32Array) || coefficients.length !== field.data.length
    || !(valid instanceof Uint8Array) || valid.length !== field.count
    || levels.length !== (atlas.mapped ? atlas.maxMip+1 : 0)
    || levels.some((l,m) => !(l instanceof Float32Array) || l.length !== (atlas.size >> m)**2*4)) {
    throw new Error('Invalid lighting data. Rebake or clear it.');
  }
  // Rasterization may have dropped charts without a single covered sample.
  const skipped = new Set(saved.skipped);
  let index = 0;
  for (const { bindings } of atlas.placements.values()) for (const binding of bindings) {
    if (skipped.has(index++) && typeof binding.tile !== 'string') {
      binding.tile = 'tiny';
      atlas.mapped--;
      atlas.mappedArea -= binding.area;
    }
  }
  field.data = coefficients;
  field.valid = valid;
  return { atlas, receivers, levels, field, visibility, covered, paddingScratchBytes: 0,
    replacesEnvironmentDiffuse: false };
}

// One transaction per operation. An interrupted replacement leaves the old
// record intact. Close each connection so the cache can be removed or upgraded.
export async function lightingRecord(key: string, signal: AbortSignal, value?: RecordData | null,
  current?: () => boolean) {
  signal.throwIfAborted();
  const db = await new Promise<IDBDatabase>((resolve,reject) => {
    const request = indexedDB.open('shadergraph-indirect',1);
    request.onupgradeneeded = () => request.result.createObjectStore('scenes');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    signal.throwIfAborted();
    if (current && !current()) throw new Error('Scene changed before the bake could be saved.');
    return await new Promise<RecordData | undefined>((resolve,reject) => {
      const tx = db.transaction('scenes',value === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('scenes');
      const read = value === undefined ? store.get(key) : undefined;
      if (value === null) store.delete(key);
      else if (value) store.put(value,key);
      const abort = () => {
        // A committed transaction may already have queued its completion event.
        try { tx.abort(); } catch (error) {
          if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
        }
      };
      signal.addEventListener('abort',abort);
      tx.oncomplete = () => {
        signal.removeEventListener('abort',abort);
        resolve(read?.result);
      };
      tx.onabort = () => {
        signal.removeEventListener('abort',abort);
        reject(signal.reason ?? tx.error ?? new Error('Lighting storage unavailable'));
      };
    });
  } finally {
    db.close();
  }
}
