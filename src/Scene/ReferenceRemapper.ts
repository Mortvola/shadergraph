import { observable, runInAction } from 'mobx';
import type SceneNode from './Types/SceneNode';
import {
  descendants, referenceFor, referenceKey, SceneReferenceIndex, type ReferenceResolution, type ReferenceStatus,
  type SceneObjectReference,
} from './SceneObjectReference.ts';

type Address = SceneObjectReference;
type Endpoint = SceneNode | { token: string, address: Address, objectId: number } | undefined;
type Binding = { root: Endpoint, target: Endpoint };
type Status = ReferenceResolution['status'] | 'conflict';
export type TrackedReference = {
  readonly current: { readonly status: Status, readonly address: Address, readonly node?: SceneNode };
  dispose(): void;
};

export function cameraStatus(binding?: TrackedReference): ReferenceStatus {
  const current = binding?.current;
  if (!current) return 'unassigned';
  if (current.status !== 'resolved') return current.status;
  if (!current.node?.sceneObject.components.Camera) return 'incompatible';
  return current.node.active ? 'resolved' : 'inactive';
}

// A single structural edit can affect many targets relative to the same player.
function indexes() {
  const cache = new Map<SceneNode, SceneReferenceIndex>();
  return (root: SceneNode) => {
    let index = cache.get(root);
    if (!index) {
      index = new SceneReferenceIndex(descendants(root, false));
      cache.set(root, index);
    }
    return index;
  };
}

function live(endpoint: Endpoint): endpoint is SceneNode {
  return !!endpoint && !('token' in endpoint);
}

// Track actual placements while editing. Never infer identity from a later
// lookup of a stale address. Handles belong to one expanded scene lifetime.
export class ReferenceRemapper {
  private readonly entries = new Set<{
    bindings: Binding[],
    update(status: Status, address?: Address): void,
  }>();

  // Supply all consumers for a shared value. If the full set isn't known,
  // track individual candidates only and leave the saved asset untouched.
  track(roots: readonly SceneNode[], address: Address): TrackedReference {
    const state = observable.box<TrackedReference['current']>({ status: 'resolved', address }, { deep: false });
    const entry = {
      bindings: [] as Binding[],
      update(status: Status, next?: Address) {
        const prior = state.get();
        // A conversion can replace the placement even when its relative address is unchanged.
        const target = entry.bindings.length === 1 ? entry.bindings[0].target : undefined;
        const node = status === 'resolved' && live(target) ? target : undefined;
        if (prior.status === status && prior.node === node
          && (!next || referenceKey(prior.address) === referenceKey(next))) return;
        state.set({ status, address: next ?? prior.address, node });
      },
    };
    const handle = { get current() { return state.get(); }, dispose: () => { this.entries.delete(entry); } };
    const index = indexes();
    for (const root of roots) {
      const result = index(root).resolve(address);
      if (result.status !== 'resolved') {
        entry.update(result.status);
        return handle;
      }
      entry.bindings.push({ root, target: result.node });
    }
    if (roots.length) {
      entry.update('resolved');
      this.entries.add(entry);
    } else entry.update('missing');
    return handle;
  }

  private refresh(map: (endpoint: Endpoint) => Endpoint) {
    const index = indexes();
    runInAction(() => {
      for (const entry of this.entries) {
        let status: Status = 'resolved';
        let candidate: Address | undefined;
        // Always update both endpoints of every consumer, even on disagreement.
        // Undo can bring all consumers back into agreement.
        for (const binding of entry.bindings) {
          const root = binding.root = map(binding.root);
          const target = binding.target = map(binding.target);
          if (!live(root) || !live(target)) {
            status = 'missing';
            continue;
          }
          const address = referenceFor(root, target);
          if (!address) {
            status = 'missing';
            continue;
          }
          const match = index(root).resolve(address);
          if (match.status !== 'resolved' || match.node !== target) {
            status = 'ambiguous';
          } else if (candidate && referenceKey(candidate) !== referenceKey(address)) {
            status = 'conflict';
          } else {
            candidate = address;
          }
        }
        entry.update(status, status === 'resolved' ? candidate : undefined);
      }
    });
  }

  moved() {
    if (this.entries.size) this.refresh(endpoint => endpoint);
  }

  removed(subtree: SceneNode, token?: string) {
    if (!this.entries.size) return;
    this.refresh(endpoint => {
      if (!live(endpoint)) return endpoint;
      const address = referenceFor(subtree, endpoint);
      if (!address) return endpoint;
      return token ? { token, address, objectId: endpoint.sceneObject.id } : undefined;
    });
  }

  restored(subtree: SceneNode, token: string) {
    if (!this.entries.size) return;
    const index = new SceneReferenceIndex(descendants(subtree, false));
    this.refresh(endpoint => {
      if (!endpoint || live(endpoint) || endpoint.token !== token) return endpoint;
      const match = index.resolve(endpoint.address);
      return match.status === 'resolved' && match.node.sceneObject.id === endpoint.objectId ? match.node : undefined;
    });
  }

  converted(
    before: SceneNode, after: SceneNode, modifierId: number, changed: readonly { id: number, sceneId: number }[],
  ) {
    if (!this.entries.size) return;
    // TreeUtils.createPrefab and undoConversion XOR only the rows moved
    // between definitions. Nested prefab contents retain their original IDs.
    const rows = new Set(changed.map(row => row.sceneId + '/' + row.id));
    const translate = (row: { sceneId: number, id: number }) =>
      rows.has(row.sceneId + '/' + row.id) ? row.id ^ modifierId : row.id;
    const index = new SceneReferenceIndex(descendants(after, false));
    this.refresh(endpoint => {
      if (!live(endpoint)) return endpoint;
      const instancePath: number[] = [];
      for (let node = endpoint; node !== before; node = node.parent) {
        if (!node.parent) return endpoint;
        if (node.modifierNode) instancePath.push(translate(node.modifierNode));
      }
      const match = index.resolve({
        instancePath: instancePath.reverse(), nodeId: endpoint === before ? null : translate(endpoint),
      });
      return match.status === 'resolved' && match.node.sceneObject.id === endpoint.sceneObject.id
        ? match.node : undefined;
    });
  }

  clear() {
    this.refresh(() => undefined);
    this.entries.clear();
  }
}
