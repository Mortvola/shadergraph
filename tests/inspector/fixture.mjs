/* global structuredClone */
import Scene from '../../src/Scene/Types/Scene';
import Http from '../../src/Http/src';

// Simulate persistence at the HTTP boundary. Reload through the normal scene loader
// with a fresh copy so optimistic edits cannot mutate the saved fixture.
export function fixture(extra = []) {
  const root = { id: 1, sceneId: 1 };
  const data = {
    root,
    nodes: [
      { ...root, sceneObjectId: 1, children: [2, 3] },
      ...[2, 3].map(id => ({ id, sceneId: 1, rootNodeId: 4, rootSceneId: 2, modifications: [] })),
      { id: 4, sceneId: 2, sceneObjectId: 4, children: [5] },
      { id: 5, sceneId: 2, rootNodeId: 6, rootSceneId: 3, modifications: [] },
      { id: 6, sceneId: 3, sceneObjectId: 6 },
    ],
    objects: [
      { id: 1, name: 'World', components: ['Transform', 'Light', 'AnimationPlayer'] },
      { id: 4, name: 'Assembly', components: ['Transform'] },
      { id: 6, name: 'Lamp', components: ['Transform', 'Light'] },
    ],
    components: [
      ...[1, 4, 6].map(sceneObjectId => ({ sceneObjectId, type: 'Transform', props: {} })),
      ...[1, 6].map(sceneObjectId => ({ sceneObjectId, type: 'Light', props: { lightType: 'point', linear: 1 } })),
      { sceneObjectId: 1, type: 'AnimationPlayer', props: {
        clips: [{ alias: 'Slide', clipId: 1 }], autoplay: 'Slide', speed: 1,
      } },
    ],
  };
  for (const component of extra) {
    data.objects.find(object => object.id === component.sceneObjectId).components.push(component.type);
    data.components.push(component);
  }
  const writes = [];
  const response = body => ({ ok: true, body: async () => structuredClone(body) });
  const base = type => data.components.find(c => c.sceneObjectId === 6 && c.type === type).props;
  const placement = data.nodes.find(n => n.id === 2);
  let applied;
  Http.get = async url => {
    if (url !== '/api/tree-nodes/1/1') throw new Error(url);
    return response(data);
  };
  Http.patch = async (url, body) => {
    writes.push(url);
    if (url === '/api/animation-clips/1') {
      return response({ id: 1, revision: body.expectedRevision + 1, descriptor: body.descriptor });
    }
    const match = url.match(/^\/api\/scene-objects\/1\/components\/(\w+)\/(property|properties)$/);
    if (!match) throw new Error('Unexpected patch ' + url);
    const [, type, endpoint] = match;
    const changes = endpoint === 'properties' ? body.changes : [body];
    const fields = changes.map(c => c.path.join('.')).join(',');
    if (endpoint === 'properties' && fields !== {
      Light: 'constant,linear,quadratic', AnimationPlayer: 'clips,autoplay',
    }[type]) throw new Error('Unexpected batch ' + fields);
    const saved = data.components.find(c => c.sceneObjectId === 1 && c.type === type).props;
    for (const change of changes) {
      const field = change.path.join('.');
      if (change.value === null) delete saved[field];
      else saved[field] = change.value.value;
    }
    return response(saved);
  };
  Http.put = async (url, body) => {
    writes.push(url);
    const { change, remove, apply, replayApply, pathId } = body;
    if (url !== '/api/node-modifications' || body.modifierNodeId !== placement.id || pathId !== (6 ^ 5)) {
      throw new Error('Unexpected override ' + JSON.stringify(body));
    }
    const modifications = { ...placement.modifications[0]?.sceneObject };
    const key = change?.key ?? remove?.key ?? apply?.key ?? applied?.key;
    let next;
    if (change) next = change.value;
    else if (remove) {
      next = { ...modifications[key] };
      delete next[remove.propertyPath];
    } else if (replayApply?.token === 'apply-field') {
      const undo = replayApply.direction === 'undo';
      Object.assign(base(key), undo ? applied.before : applied.after);
      next = undo ? applied.local : applied.remaining;
    } else {
      const path = apply?.propertyPath;
      const local = modifications[key];
      if (!path || !Object.hasOwn(local, path)) throw new Error('Expected a local field to apply');
      next = { ...local };
      delete next[path];
      applied = { key, before: { [path]: base(key)[path] }, after: { [path]: local[path] }, local, remaining: next };
      Object.assign(base(key), applied.after);
    }
    if (next && !Object.keys(next).length) next = undefined;
    if (next) modifications[key] = next;
    else delete modifications[key];
    placement.modifications = Object.keys(modifications).length
      ? [{ pathId, sceneObject: modifications, addedNodes: [] }] : [];
    return response({ modifications, base: base(key), applyToken: apply ? 'apply-field' : undefined });
  };
  return {
    writes,
    load: () => Scene.fromDescriptor({ id: 1, name: 'World', rootNodeId: 1 }),
  };
}
