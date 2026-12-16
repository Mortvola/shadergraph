/* global structuredClone */
import Scene from '../../src/Scene/Types/Scene';
import Http from '../../src/Http/src';

// Simulate persistence at the HTTP boundary. Reload through the normal scene loader
// with a fresh copy so optimistic edits cannot mutate the saved fixture.
export function fixture() {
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
  const writes = [];
  const response = body => ({ ok: true, body: async () => structuredClone(body) });
  const light = id => data.components.find(c => c.sceneObjectId === id && c.type === 'Light').props;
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
    const batch = url === '/api/scene-objects/1/components/Light/properties';
    const changes = batch ? body.changes : [body];
    if (batch ? changes.map(c => c.path.join('.')).join(',') !== 'constant,linear,quadratic'
      : url !== '/api/scene-objects/1/components/Light/property') throw new Error('Unexpected patch ' + url);
    for (const change of changes) {
      const field = change.path.join('.');
      if (change.value === null) delete light(1)[field];
      else light(1)[field] = change.value.value;
    }
    return response(light(1));
  };
  Http.put = async (url, body) => {
    writes.push(url);
    const { change, remove, apply, replayApply, pathId } = body;
    if (url !== '/api/node-modifications' || body.modifierNodeId !== placement.id || pathId !== (6 ^ 5)) {
      throw new Error('Unexpected override ' + JSON.stringify(body));
    }
    const local = placement.modifications[0]?.sceneObject.Light;
    let next;
    if (change?.key === 'Light') next = change.value;
    else if (replayApply?.token === 'apply-linear') {
      const undo = replayApply.direction === 'undo';
      light(6).linear = undo ? applied.before : applied.after;
      if (undo) next = { linear: applied.after };
    } else {
      const field = apply ?? remove;
      if (field?.key !== 'Light' || field.propertyPath !== 'linear') throw new Error('Expected Light.linear');
      if (apply) {
        applied = { before: light(6).linear, after: local.linear };
        light(6).linear = local.linear;
      }
    }
    const modifications = next ? { Light: next } : {};
    placement.modifications = next ? [{ pathId, sceneObject: modifications, addedNodes: [] }] : [];
    return response({ modifications, base: light(6), applyToken: apply ? 'apply-linear' : undefined });
  };
  return {
    writes,
    load: () => Scene.fromDescriptor({ id: 1, name: 'World', rootNodeId: 1 }),
  };
}
