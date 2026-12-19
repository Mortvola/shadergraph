import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

async function read(path) {
  const response = await globalThis.fetch('http://localhost:3000/api/' + path, { redirect: 'error' });
  assert(response.ok, path);
  return path.endsWith('/file') ? createHash('sha256').update(await response.bytes()).digest('hex')
    : response.json();
}

// Include asset bytes and scene references, even for unassigned room assets.
export async function roomFingerprints() {
  const result = {};
  for (const { id, name } of await read('projects')) {
    if (!name.startsWith('The Music Room')) continue;
    const entries = {};
    async function record(path) {
      return entries[path] = await read(path);
    }
    async function folder(key) {
      for (const { type, itemId, id: child } of await record('folders/' + key)) {
        if (type === 'folder') await folder(child);
        else if (type === 'scene') {
          const scene = await record('scenes/' + itemId);
          await record('tree-nodes/' + itemId + '/' + scene.rootNodeId);
        } else {
          const path = (type === 'shader' ? 'shader-descriptors' : type + 's') + '/' + itemId;
          await record(path);
          if (type === 'texture' || type === 'environment') await record(path + '/file');
        }
      }
    }
    const project = await record('projects/' + id);
    await record('projects/' + id + '/animation-clips');
    await folder(project.rootFolder);
    result[id] = { name, responses: Object.keys(entries).length,
      sha256: createHash('sha256').update(JSON.stringify(entries)).digest('hex') };
  }
  for (const id of [12, 14, 17, 18, 19]) assert(result[id], 'Missing room ' + id);
  return result;
}
