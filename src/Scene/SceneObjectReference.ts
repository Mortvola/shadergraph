import type SceneNode from './Types/SceneNode';

// Relative to a chosen expanded root. Only prefab boundaries below that root
// contribute to the path, including a boundary on the target itself.
export type SceneObjectReference = {
  readonly instancePath: readonly number[];
  readonly nodeId: number | null;
};

export function isSceneObjectReference(value: unknown): value is SceneObjectReference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { nodeId, instancePath } = value as Partial<SceneObjectReference>;
  if (!Array.isArray(instancePath)) return false;
  if (nodeId === null) return instancePath.length === 0;
  if (!Number.isSafeInteger(nodeId)) return false;
  for (const id of instancePath) if (!Number.isSafeInteger(id)) return false;
  return true;
}

// Also used by persisted animation targets. Ignore component and property metadata.
export function referenceKey({ instancePath, nodeId }: SceneObjectReference) {
  return JSON.stringify([instancePath, nodeId]);
}

export function referenceFor(root: SceneNode, target: SceneNode): SceneObjectReference | undefined {
  const instancePath: number[] = [];
  for (let node = target; node !== root; node = node.parent) {
    if (!node.parent?.children.includes(node)) return undefined;
    if (node.modifierNode) instancePath.push(node.modifierNode.id);
  }
  return { instancePath: instancePath.reverse(), nodeId: target === root ? null : target.id };
}

type Entry = { node: SceneNode, address: SceneObjectReference, label: string };

export function descendants(root: SceneNode, includeLabels = true) {
  const entries: Entry[] = [];
  function visit(node: SceneNode, instancePath: number[], parent: string) {
    const label = includeLabels ? parent + (node.sceneObject.name.get() || 'Object') : '';
    const address = { nodeId: node === root ? null : node.id, instancePath };
    entries.push({ node, address, label });
    for (const child of node.children) {
      visit(child, child.modifierNode ? [...instancePath, child.modifierNode.id] : instancePath,
        includeLabels ? label + ' / ' : '');
    }
  }
  visit(root, [], '');
  return entries;
}

export type ReferenceResolution =
  | { status: 'resolved', node: SceneNode }
  | { status: 'missing' | 'ambiguous' | 'invalid' };

export type ReferenceStatus = ReferenceResolution['status'] | 'unassigned' | 'incompatible' | 'inactive' | 'conflict';

export const referenceLabels: Record<ReferenceStatus, string> = {
  resolved: 'Resolved', unassigned: 'Unassigned', invalid: 'Invalid reference', missing: 'Missing object',
  ambiguous: 'Ambiguous reference', incompatible: 'Incompatible target', inactive: 'Inactive',
  conflict: 'Conflicting targets',
};
type Compatible = (node: SceneNode) => boolean;
export type ReferenceBinding = {
  readonly status: Exclude<ReferenceStatus, 'conflict'>;
  readonly node?: SceneNode;
};

// Snapshot of one expanded hierarchy. Rebuild on structural changes, then
// retain resolved nodes for runtime use. A duplicate stays ambiguous even
// when only one of the two nodes has the requested component.
export class SceneReferenceIndex {
  private readonly nodes = new Map<string, SceneNode | null>();

  constructor(entries: readonly Entry[]) {
    for (const { node, address } of entries) {
      const key = referenceKey(address);
      this.nodes.set(key, this.nodes.has(key) ? null : node);
    }
  }

  // Binding plans already have keys. Avoid serializing each track again.
  lookup(key: string) {
    return this.nodes.get(key);
  }

  resolve(reference: unknown): ReferenceResolution {
    if (!isSceneObjectReference(reference)) return { status: 'invalid' };
    const node = this.lookup(referenceKey(reference));
    if (node === undefined) return { status: 'missing' };
    if (node === null) return { status: 'ambiguous' };
    return { status: 'resolved', node };
  }

  // A nullable slot is distinct from the valid self address { instancePath: [], nodeId: null }.
  // Rebind after structural changes. Availability can recover on the same placement
  // without repeating the lookup. Runtime consumers retain the node or its live handle.
  bind(reference: unknown, compatible?: Compatible): ReferenceBinding {
    if (reference === null) return { status: 'unassigned' };
    const result = this.resolve(reference);
    if (result.status !== 'resolved') return result;
    const { node } = result;
    return {
      node,
      get status() {
        if (compatible && !compatible(node)) return 'incompatible';
        return node.active ? 'resolved' : 'inactive';
      },
    };
  }

  // Validate a deliberate selection against the current hierarchy before an owner
  // commits it. An inactive placement can still be selected.
  repair(selected: SceneNode, compatible?: Compatible): SceneObjectReference | undefined {
    const root = this.lookup(referenceKey({ instancePath: [], nodeId: null }));
    if (!root) return undefined;
    const address = referenceFor(root, selected);
    if (!address || this.lookup(referenceKey(address)) !== selected || (compatible && !compatible(selected))) {
      return undefined;
    }
    return address;
  }
}
