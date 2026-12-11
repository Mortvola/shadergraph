import { observable, runInAction } from 'mobx';
import { store } from '../../State/store';
import Http from '../../Http/src';
import SaveQueue from '../../State/SaveQueue';
import confirmSceneDiscard from '../../State/confirmSceneDiscard';
import { isTreeNodeDescriptor, type SceneDescriptor } from './Types';
import type {
  ItemResponse,
  ModificationEntry,
  NodeId,
  NodesResponse2, SceneId, SceneInterface, SceneItemType, SceneObjectDescriptor,
  SceneObjectInterface, SceneObjectModifications, TransformPropsDescriptor, TreeNodeDescriptor,
} from './Types';
import SceneNode from './SceneNode';
import SceneObject, { type ComponentMap } from './SceneObject';
import ModifierNode from './ModifierNode';
import { isModifierNode } from './ModifierNode';
import ProjectItem from '../../Project/Types/ProjectItem';
import { type FolderInterface } from '../../Project/Types/types';
import {
  type ComponentPropsDescriptor,
  ComponentType, type TransformPropsInterface,
} from '../../Renderer/Types';
import type PropsBase from '../../Renderer/Properties/PropsBase';

type ModifierNodeEntry = { modifier: ModifierNode, node?: SceneNode }

type OverrideKey = { key: ComponentType, propertyPath?: string }
type OverrideAddress = { modifierNodeId: number, sceneId: number, pathId: number }
type OverrideOperation =
  | { change: { key: ComponentType, value: unknown, previous: unknown } }
  | { apply: OverrideKey & { nodeId: number, sceneId: number } }
  | { remove: OverrideKey }
  | { source: OverrideKey & OverrideAddress }

type OverrideResult = {
  modifications: SceneObjectModifications,
  base?: ComponentPropsDescriptor | string,
  sourceModifications?: SceneObjectModifications,
}

type PositionEdit = {
  objectId: number;
  axis: 0 | 1 | 2;
  before: number;
  after: number;
};

type PositionGroup = {
  node: SceneNode;
  axis: 0 | 1 | 2;
};

type PositionDraft = {
  group: PositionGroup;
  value: number;
};

class Scene implements SceneInterface {
  id: number;

  name: string = '';

  @observable
  accessor rootStack: SceneNode[] = []

  @observable
  accessor root: SceneNode | undefined

  private renderedScene: SceneNode | undefined

  @observable
  accessor selectedNode: SceneNode | null = null;

  draggingNode: SceneNode | null = null;

  private nodes: Map<SceneId, Map<NodeId, TreeNodeDescriptor | ModifierNode>> = new Map()

  private objects: Map<number, {
    descriptor: SceneObjectDescriptor,
    components: ComponentMap,
  }> = new Map()

  @observable
  accessor treeError: string | null = null;

  private readonly saves = new SaveQueue<string>();

  @observable.shallow
  private accessor positionUndo: PositionEdit[] = [];

  @observable.shallow
  private accessor positionRedo: PositionEdit[] = [];

  @observable
  accessor positionEditPending = false;

  @observable.ref
  private accessor positionDraft: PositionDraft | undefined;

  @observable
  private accessor positionWrites = 0;

  private positionGroup?: PositionGroup;

  private positionTimer?: ReturnType<typeof setTimeout>;

  private readonly latestPositionDrafts = new Map<string, PositionDraft>();

  get positionSavePending() {
    return this.positionEditPending || this.positionDraft !== undefined || this.positionWrites > 0;
  }

  get canUndoPosition() {
    return !this.positionEditPending && (this.positionUndo.length > 0 || this.positionSavePending);
  }

  get canRedoPosition() {
    return !this.positionSavePending && this.positionRedo.length > 0;
  }

  get saveErrors(): ReadonlyMap<string, string> {
    return this.saves.errors;
  }

  private treeNavigation = 0;

  get pendingSaves(): Promise<void> {
    this.finishPositionEdit();
    return this.saves.pending;
  }

  get hasUnsavedEdits(): boolean {
    return this.saves.unsaved.size > 0;
  }

  constructor(id: number) {
    this.id = id
  }

  processModifications(modifications: (ModificationEntry & { sceneId: number, nodeId: number })[]) {
    for (const mod of modifications) {
      const modNode = this.getNode(mod.nodeId, mod.sceneId)

      if (isModifierNode(modNode)) {
        modNode.modifications.set(mod.pathId, {
          pathId: mod.pathId,
          sceneObject: mod.sceneObject,
          addedNodes: mod.addedNodes,
        })
      }
    }
  }

  private getNodesMap(sceneId: number) {
    let nodeMap = this.nodes.get(sceneId)

    if (nodeMap === undefined) {
      nodeMap = new Map()
      this.nodes.set(sceneId, nodeMap)
    }

    return nodeMap;
  }

  private getNode(nodeId: number, sceneId: number) {
    const nodeMap = this.getNodesMap(sceneId)

    return nodeMap.get(nodeId)
  }

  updateCachedParent(sceneId: number, nodeId: number, oldParentId: number | null, newParentId: number | null) {
    // Prefab attachments are stored in modifications. Only ordinary parents have child ID lists.
    if (oldParentId !== null) {
      const oldParent = this.getNode(oldParentId, sceneId);
      if (oldParent && isTreeNodeDescriptor(oldParent)) {
        oldParent.children = oldParent.children?.filter((id) => id !== nodeId);
      }
    }

    if (newParentId !== null) {
      const newParent = this.getNode(newParentId, sceneId);
      if (newParent && isTreeNodeDescriptor(newParent) && !newParent.children?.includes(nodeId)) {
        newParent.children = [...(newParent.children ?? []), nodeId];
      }
    }
  }

  private processNodeResponse(response: NodesResponse2, parent?: SceneNode) {
    for (const node of response.nodes) {
      const nodesMap = this.getNodesMap(node.sceneId)

      // TODO: consider updating the node in the map
      if (!nodesMap.has(node.id)) {
        if (isTreeNodeDescriptor(node)) {
          nodesMap.set(node.id, node)
        } else {
          const modNode = new ModifierNode(node)
          nodesMap.set(node.id, modNode)
        }
      }
    }

    for (const obj of response.objects) {
      const components = new Map()

      for (const component of response.components) {
        if (component.sceneObjectId === obj.id) {
          components.set(component.type, component.props)
        }
      }

      this.objects.set(obj.id, { descriptor: obj, components })
    }

    if (response.modifications) {
      this.processModifications(response.modifications)
    }

    if (response.deletedNodes) {
      for (const deletedNode of response.deletedNodes) {
        const nodesMap = this.getNodesMap(deletedNode.sceneId)

        nodesMap.delete(deletedNode.id)
      }
    }

    // If there is a parent node and the scene IDs match then
    // add the root to the parent's list of children
    if (parent && response.root.sceneId === parent.sceneId) {
      const parentNode = this.getNode(parent.id, parent.sceneId)

      if (isTreeNodeDescriptor(parentNode)) {
        parentNode.children?.push(response.root.id)
      }
    }
  }

  updateObjectComponent(sceneObjectId: number, type: ComponentType, descriptor: ComponentPropsDescriptor) {
    const snapshot = JSON.parse(JSON.stringify(descriptor)) as ComponentPropsDescriptor;
    const key = `base:${sceneObjectId}:${type}`;
    const object = this.objects.get(sceneObjectId);
    const label = object?.descriptor.name ?? 'scene object';
    const failure = `Unsaved changes to "${label}".`;

    return this.saves.enqueue(key, failure, () => this.persistObjectComponent(sceneObjectId, type, snapshot));
  }

  private async persistObjectComponent(objectId: number, type: ComponentType, snapshot: ComponentPropsDescriptor) {
    const url = `/api/scene-objects/${objectId}`;
    const response = await Http.patch(type === ComponentType.Self ? url : `${url}/components/${type}`, snapshot);
    if (!response.ok) {
      throw new Error(await response.errorMessage('The scene save was rejected.'));
    }

    const current = this.objects.get(objectId);
    if (current) {
      if (type === ComponentType.Self) {
        current.descriptor = snapshot as SceneObjectDescriptor;
      } else {
        current.components.set(type, snapshot);
      }
    }
  }

  setPositionAxis(node: SceneNode, axis: 0 | 1 | 2, value: number): void {
    if (this.positionEditPending || node.scene !== this || !node.sceneObject.isTopLevel
      || node.modifierNode || !Number.isFinite(value)) {
      return;
    }

    if (this.positionGroup?.node !== node || this.positionGroup.axis !== axis) {
      this.finishPositionEdit();
      this.positionGroup = { node, axis };
    }

    const draft = { group: this.positionGroup, value };
    this.latestPositionDrafts.set(this.positionKey(draft.group), draft);
    runInAction(() => { this.positionDraft = draft; });
    this.applyPositionAxis(node, axis, value);

    clearTimeout(this.positionTimer);
    this.positionTimer = setTimeout(() => this.flushPositionDraft(), 250);
  }

  finishPositionEdit(): void {
    this.positionGroup = undefined;
    this.flushPositionDraft();
  }

  private positionKey({ node, axis }: PositionGroup): string {
    return `${node.sceneObject.id}:${axis}`;
  }

  private applyPositionAxis(node: SceneNode, axis: 0 | 1 | 2, value: number) {
    const transform = node.sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
    if (transform) {
      const translate = [...transform.translate.get()];
      translate[axis] = value;
      node.sceneObject.updateComponent(ComponentType.Transform, { translate }, false);
    }
  }

  private flushPositionDraft() {
    clearTimeout(this.positionTimer);
    const draft = this.positionDraft;
    if (!draft) {
      return;
    }

    const { group, value } = draft;
    const { node, axis } = group;
    const objectId = node.sceneObject.id;
    const key = this.positionKey(group);
    runInAction(() => {
      this.positionDraft = undefined;
      this.positionWrites++;
    });

    const save = this.saves.enqueue('position-edit', 'Could not save the position.', async () => {
      const before = await this.persistPositionAxis(objectId, axis, value);
      if (before !== value) {
        runInAction(() => {
          this.positionUndo.push({ objectId, axis, before, after: value });
          if (this.positionUndo.length > 50) {
            this.positionUndo.shift();
          }
          this.positionRedo = [];
        });
      }
    }, false);
    void save.then(() => {
      if (this.latestPositionDrafts.get(key) === draft) {
        this.latestPositionDrafts.delete(key);
        if (this.saves.errors.has('position-edit')) {
          const transform = this.objects.get(objectId)?.components.get(ComponentType.Transform) as TransformPropsDescriptor | undefined;
          if (transform) {
            this.applyPositionAxis(node, axis, transform.translate?.[axis] ?? 0);
          }
        }
      }
      runInAction(() => { this.positionWrites--; });
    });
  }

  async stepPositionHistory(direction: 'undo' | 'redo'): Promise<void> {
    if (direction === 'undo' ? !this.canUndoPosition : !this.canRedoPosition) {
      return;
    }
    const wasSaving = this.positionSavePending;
    this.finishPositionEdit();
    runInAction(() => { this.positionEditPending = true; });
    try {
      await this.saves.pending;
      if (wasSaving && this.saves.errors.has('position-edit')) {
        return;
      }
      const from = direction === 'undo' ? this.positionUndo : this.positionRedo;
      const to = direction === 'undo' ? this.positionRedo : this.positionUndo;
      const edit = from.at(-1);
      if (!edit) {
        return;
      }

      await this.saves.enqueue('position-history', `Could not ${direction} the position change.`, async () => {
        const reverting = direction === 'undo';
        await this.persistPositionAxis(
          edit.objectId, edit.axis, reverting ? edit.before : edit.after, reverting ? edit.after : edit.before,
        );
        runInAction(() => {
          from.pop();
          to.push(edit);
        });
        this.refreshSavedPosition(edit.objectId);
      }, false);
    } finally {
      runInAction(() => { this.positionEditPending = false; });
    }
  }

  private async persistPositionAxis(objectId: number, axis: 0 | 1 | 2, value: number, expected?: number) {
    const type = ComponentType.Transform;
    if (this.saves.unsaved.has(`base:${objectId}:${type}`)) {
      throw new Error('Resolve the unsaved transform changes first.');
    }

    const transform = this.objects.get(objectId)?.components.get(type) as TransformPropsDescriptor | undefined;
    if (!transform) {
      throw new Error('The scene object no longer has a transform.');
    }
    const translate = [0, 1, 2].map((index) => transform.translate?.[index] ?? 0);
    const before = translate[axis];
    if (expected !== undefined && before !== expected) {
      throw new Error('The saved position has changed since this history step.');
    }
    if (before !== value) {
      translate[axis] = value;
      await this.persistObjectComponent(objectId, type, { ...transform, translate });
    }
    return before;
  }

  private refreshSavedPosition(objectId: number) {
    try {
      this.rebuildSceneObject(objectId, ComponentType.Transform);
    } catch {
      runInAction(() => {
        this.treeError = 'The position was saved, but the scene could not be refreshed. Reopen the scene.';
      });
    }
  }

  static async fromDescriptor(descriptor: SceneDescriptor) {
    const scene = new Scene(descriptor.id);

    scene.name = descriptor.name;

    const response = await Http.get<NodesResponse2>(
      `/api/tree-nodes/${descriptor.id}/${descriptor.rootNodeId}`,
    )

    if (response.ok) {
      const body = await response.body();

      scene.processNodeResponse(body)

      await scene.pushTree(body.root.id, body.root.sceneId)
    }

    return scene;
  }

  getModifiers(start: SceneNode | undefined) {
    const modifiers: { modifier: ModifierNode, node?: SceneNode }[] = []

    let node: SceneNode | undefined = start

    for(;;) {
      if (node == null) {
        break;
      }

      if (node.modifierNode != null) {
        modifiers.push({
          modifier: node.modifierNode,
          node,
        })
      }

      node = node.parentModifierNode?.parent ?? node.parent
    }

    modifiers.reverse()

    return modifiers
  }

  private getParentModifierNode(nodeId: number, parent: SceneNode, modifiers: ModifierNodeEntry[]) {
    let pathId = 0;
    for (let i = modifiers.length - 1; i >= 0; i -= 1) {
      const modifier = modifiers[i].modifier

      const { addedNodes } = modifier.getModificationEntry(parent.id ^ pathId);

      if (addedNodes.some((id) => id === nodeId)) {
        return modifiers[i].node
      }

      pathId ^= modifier.id
    }
  }

  getObject(id: number) {
    const object = this.objects.get(id)

    if (object) {
      return SceneObject.fromDescriptor(object.descriptor, object.components)
    }
  }

  async createTree(rootNodeId: number, rootSceneId: number, parent?: SceneNode) {
    let root: SceneNode | undefined;

    type Ancestor = { key: string, parent?: Ancestor };
    type StackEntry = {
      ancestor?: Ancestor,
      nodeId: number,
      sceneId: number,
      parent?: SceneNode,
      modifiers: ModifierNodeEntry[],
      parentModifierNode?: SceneNode,
    }

    const modifiers = this.getModifiers(parent)

    let stack: StackEntry[] = [{
      nodeId: rootNodeId,
      sceneId: rootSceneId,
      parent,
      modifiers,
      parentModifierNode: parent ? this.getParentModifierNode(rootNodeId, parent, modifiers) : undefined,
    }]

    while (stack.length > 0) {
      const { nodeId, sceneId, parent, modifiers, parentModifierNode, ancestor } = stack[0]
      stack = stack.slice(1)

      const key = [`${sceneId}:${nodeId}`, ...modifiers.map(({ modifier }) => `${modifier.sceneId}:${modifier.id}`)]
        .join('/');
      // The same stored node can appear in different prefab instances along one visible branch.
      for (let entry = ancestor; entry; entry = entry.parent) {
        if (entry.key === key) {
          throw new Error('The scene hierarchy contains a cycle. Check its prefab references.');
        }
      }
      const ancestry = { key, parent: ancestor };

      const descriptor = this.getNode(nodeId, sceneId)

      if (descriptor) {
        if (isModifierNode(descriptor)) {
          if (modifiers.some(({ modifier }) => modifier === descriptor)) {
            throw new Error('The scene hierarchy contains a cycle. Check its prefab references.');
          }
          stack.push({
            ancestor: ancestry,
            nodeId: descriptor.rootNodeId,
            sceneId: descriptor.rootSceneId,
            parent,
            modifiers: [...modifiers, { modifier: descriptor }],
            parentModifierNode,
          })
        } else {
          // Get the object entry from the map of objects
          // If the entry was found but the object has not yet
          // been created then create the object and store it in
          // the map entry.
          const o = this.objects.get(descriptor.sceneObjectId)

          if (o === undefined) {
            throw new Error('object entry not found')
          }

          const object = SceneObject.fromDescriptor(o.descriptor, o.components)

          if (object == null) {
            throw new Error('object not set')
          }

          // Find any object modifiers in the modifider nodes
          // and apply the modifications.
          let pathId = 0;
          for (let i = modifiers.length - 1; i >= 0; i -= 1) {
            const modifier = modifiers[i].modifier

            const mods = modifier.getModificationEntry(descriptor.id ^ pathId);
            object.applyModifications(mods.sceneObject, i === 0)

            // object = await modifier.getObject(descriptor.id ^ pathId, object)

            pathId ^= modifier.id
          }

          let modifierNodeEntry: ModifierNodeEntry | undefined
          if (modifiers.at(-1)?.node === undefined) {
            modifierNodeEntry = modifiers.at(-1)
          }

          const node = this.createNode(
            descriptor.id,
            descriptor.sceneId,
            object,
            modifierNodeEntry?.modifier,
            parentModifierNode,
            root ? parent : undefined,
          )

          if (modifierNodeEntry) {
            modifierNodeEntry.node = node
          }

          if (root === undefined) {
            root = node
          }

          if (descriptor.children) {
            stack.push(...descriptor.children.map((child) => ({
              ancestor: ancestry,
              nodeId: child,
              sceneId: descriptor.sceneId,
              parent: node,
              modifiers,
            })))
          }

          // Push onto the stack any nodes added through modifier nodes...
          pathId = 0;
          for (let i = modifiers.length - 1; i >= 0; i -= 1) {
            const modifier = modifiers[i].modifier

            const { addedNodes } = modifier.getModificationEntry(nodeId ^ pathId);

            for (const addedNodeId of addedNodes) {
              const added = this.getNode(addedNodeId, modifier.sceneId)

              if (added !== undefined) {
                // Remove from the stack of modifiers the current modifier
                // and the ones following
                stack.push({
                  ancestor: ancestry,
                  nodeId: added.id,
                  sceneId: added.sceneId,
                  parent: node,
                  modifiers: modifiers.slice(0, i),
                  parentModifierNode: modifiers[i].node,
                })
              }
            }

            pathId ^= modifier.id
          }
        }
      }
    }

    if (root && parent) {
      parent.addNode(root);
    }

    return root;
  }

  private rebuildSceneObject(objectId: number, componentType: ComponentType) {
    // Rebuild scene object using new descriptor and modifications
    const object = this.objects.get(objectId)

    if (object === undefined) {
      throw new Error('object not found')
    }

    // The active hierarchy already tracks which instances are attached after each tree edit.
    const pending = this.root ? [this.root] : [];
    for (let node = pending.pop(); node; node = pending.pop()) {
      for (const child of node.children) {
        pending.push(child);
      }
      if (node.sceneObject.id !== objectId) {
        continue;
      }

      const autosave = node.sceneObject.autosave;
      node.sceneObject.autosave = false;
      try {
        if (componentType === ComponentType.Self) {
          node.sceneObject.updateComponent(componentType, object.descriptor.name, false)
        } else {
          const descriptor = object.components.get(componentType)

          if (descriptor === undefined) {
            throw new Error('descriptor not found')
          }

          node.sceneObject.updateComponent(componentType, descriptor, false, true)
        }

        let n: SceneNode | undefined = node.sceneRoot;
        const editableModifier = node.getTopLevelModifierNode()?.modifierNode;

        while (n) {
          if (n.modifierNode) {
            const mods = n.modifierNode.getModificationEntry(node.getPathId(n.modifierNode));

            const componentMod = mods.sceneObject[componentType]

            if (componentMod !== undefined) {
              node.sceneObject.updateComponent(componentType, componentMod, n.modifierNode === editableModifier)
            }
          }

          n = (n.parentModifierNode?.parent ?? n.parent)?.sceneRoot
        }
      } finally {
        node.sceneObject.autosave = autosave;
      }
    }
  }

  private static overrideSaveKey(address: OverrideAddress, type: ComponentType) {
    return `override:${address.sceneId}:${address.modifierNodeId}:${address.pathId}:${type}`;
  }

  private static overrideAddress(node: SceneNode, modifier: ModifierNode): OverrideAddress {
    return { modifierNodeId: modifier.id, sceneId: modifier.sceneId, pathId: node.getPathId(modifier) };
  }

  private async updateOverride(address: OverrideAddress, operation: OverrideOperation) {
    const response = await Http.put<OverrideOperation & OverrideAddress, OverrideResult>(
      '/api/node-modifications', { ...address, ...operation },
    );
    if (!response.ok) {
      throw new Error(await response.errorMessage('The scene override request was rejected.'));
    }

    return response.body();
  }

  saveOverride(node: SceneNode, componentType: ComponentType, value: unknown): Promise<void> {
    const modifier = node.getTopLevelModifierNode()?.modifierNode;
    if (!modifier) {
      return Promise.resolve();
    }

    const address = Scene.overrideAddress(node, modifier);
    // Capture the edit now. The previous saved value is read once earlier writes have finished.
    const snapshot: unknown = JSON.parse(JSON.stringify(value ?? null));
    const key = Scene.overrideSaveKey(address, componentType);
    const failure = `Unsaved override on "${node.sceneObject.name.get()}".`;
    return this.saves.enqueue(key, failure, async () => {
      const entry = modifier.getModificationEntry(address.pathId);
      const { modifications } = await this.updateOverride(address, {
        change: { key: componentType, value: snapshot, previous: entry.sceneObject[componentType] ?? null },
      });

      runInAction(() => {
        if (Object.hasOwn(modifications, componentType)) {
          entry.sceneObject[componentType] = modifications[componentType];
        } else {
          delete entry.sceneObject[componentType];
        }
      });
    });
  }

  private revertOverride(
    node: SceneNode,
    modifier: ModifierNode,
    componentType: ComponentType,
    propertyPath?: string,
  ) {
    const address = Scene.overrideAddress(node, modifier);
    const key = Scene.overrideSaveKey(address, componentType);
    return this.saves.enqueue(key, 'Could not revert the override.', async () => {
      const { modifications } = await this.updateOverride(address, {
        remove: { key: componentType, propertyPath },
      });

      const entry = modifier.getModificationEntry(address.pathId);
      runInAction(() => { entry.sceneObject = modifications });
      this.rebuildSceneObject(node.sceneObject.id, componentType);
    }, false);
  }

  private applyOverride(
    node: SceneNode,
    modifier: ModifierNode,
    componentType: ComponentType,
    propertyPath?: string,
  ) {
    const address = Scene.overrideAddress(node, modifier);
    const key = Scene.overrideSaveKey(address, componentType);
    return this.saves.enqueue(key, 'Could not apply the override.', async () => {
      const object = this.objects.get(node.sceneObject.id);
      if (!object) {
        throw new Error('Could not find the base scene object.');
      }

      const { base, modifications } = await this.updateOverride(address, {
        apply: { key: componentType, propertyPath, nodeId: node.id, sceneId: node.sceneId },
      });

      const entry = modifier.getModificationEntry(address.pathId);
      runInAction(() => {
        if (componentType === ComponentType.Self && typeof base === 'string') {
          object.descriptor = { ...object.descriptor, name: base };
        } else if (base && typeof base === 'object') {
          object.components.set(componentType, base);
        }
        entry.sceneObject = modifications;
      });
      this.rebuildSceneObject(node.sceneObject.id, componentType);
    }, false);
  }

  private applyAsOverride(
    root: SceneNode,
    node: SceneNode,
    modifier: ModifierNode,
    componentType: ComponentType,
    propertyPath?: string,
  ) {
    const sourceModifier = root.modifierNode;
    if (!sourceModifier) {
      return;
    }

    const source = Scene.overrideAddress(node, sourceModifier);
    const key = Scene.overrideSaveKey(source, componentType);
    return this.saves.enqueue(key, 'Could not transfer the override.', async () => {
      const destination = Scene.overrideAddress(node, modifier);
      const { modifications, sourceModifications } = await this.updateOverride(destination, {
        source: { ...source, key: componentType, propertyPath },
      });

      runInAction(() => {
        modifier.getModificationEntry(destination.pathId).sceneObject = modifications;
        if (sourceModifications) {
          sourceModifier.getModificationEntry(source.pathId).sceneObject = sourceModifications;
        }
      });
      this.rebuildSceneObject(node.sceneObject.id, componentType);
    }, false);
  }

  getApplyTargets(node: SceneNode, componentType: ComponentType, propertyPath?: string) {
    const t: { label: string, action: () => void, }[] = []

    const root = node.getTopLevelModifierNode()

    if (root === undefined) {
      throw new Error('root is not defiend')
    }

    t.push({
      label: 'Revert Override',
      action: () => this.revertOverride(node, root.modifierNode!, componentType, propertyPath),
    })

    let n: SceneNode | undefined = node.sceneRoot;

    while (n) {
      if (n.sceneRoot.sceneId === node.sceneId) {
        const base = this.objects.get(node.sceneObject.id)

        if (base === undefined) {
          throw new Error('object not found')
        }

        t.push({
          label: `Apply to ${base.descriptor.name}`,
          action: () => { this.applyOverride(node, root.modifierNode!, componentType, propertyPath) },
        })
      } else if (n.modifierNode) {
        // If we reached a modifier node in the top level scene then
        // we don't need to look any further.
        if (n.modifierNode.sceneId === n.scene.root?.sceneId) {
          break;
        }

        const object = this.objects.get(n.sceneRoot.sceneObject.id)

        if (object === undefined) {
          throw new Error('object not defined')
        }

        const modifierNode = n.modifierNode

        t.push({
          label: `Apply as override in ${object.descriptor.name}`,
          action: () => { this.applyAsOverride(root, node, modifierNode, componentType, propertyPath) },
        })
      }

      n = (n.parentModifierNode?.parent ?? n.parent)?.sceneRoot
    }

    return t.reverse();
  }

  private async navigateTree(nodeId: number, sceneId: number, stack: SceneNode[]) {
    const request = ++this.treeNavigation;
    let pending: Promise<void>;
    do {
      pending = this.pendingSaves;
      await pending;
      if (request !== this.treeNavigation) {
        return false;
      }
    } while (pending !== this.pendingSaves);

    if (this.hasUnsavedEdits && !confirmSceneDiscard()) {
      return false;
    }

    runInAction(() => { this.treeError = null });
    try {
      const tree = await this.createTree(nodeId, sceneId);
      if (!tree || request !== this.treeNavigation) {
        return false;
      }

      runInAction(() => {
        this.saves.unsaved.clear();
        this.saves.errors.clear();
        this.rootStack = [...stack, tree];
        this.root = tree;
      });
      return true;
    } catch (error) {
      if (request === this.treeNavigation) {
        runInAction(() => {
          this.treeError = error instanceof Error ? error.message : 'Could not load the scene hierarchy.';
        });
      }
      return false;
    }
  }

  pushTree(nodeId: number, sceneId: number) {
    return this.navigateTree(nodeId, sceneId, this.rootStack);
  }

  popTree() {
    const previous = this.rootStack.at(-2);
    return previous
      ? this.navigateTree(previous.id, previous.sceneId, this.rootStack.slice(0, -2))
      : Promise.resolve(false);
  }

  async createPrefab(node: SceneNode, folder: FolderInterface) {
    const parent = node.parent;
    if (!parent) {
      throw new Error('Select a scene node with a parent to create a prefab.');
    }

    const { descriptor: parentDescriptor, modifierNode } = parent.getParentDescriptor()

    const payload = {
      folderId: folder.id,
      nodeId: node.modifierNodeId ?? node.id,
      ...parentDescriptor,
    }

    const sceneId = modifierNode?.modifierNode?.sceneId ?? node.sceneId

    const response = await Http.post<unknown, ItemResponse>(`/api/tree-nodes/tree/${sceneId}`, payload)

    if (!response.ok) {
      throw new Error(await response.errorMessage('Could not create the prefab.'));
    }

    try {
      const body = await response.body();

      const projectItem = new ProjectItem<SceneNode>(
        body.item.id, body.item.name, body.item.type, folder, body.item.itemId,
      );

      projectItem.item = node;

      folder.addItem(projectItem)

      this.processNodeResponse(body, parent);
      const replacement = await this.createTree(body.root.id, body.root.sceneId, parent);
      if (!replacement) {
        throw new Error('The server response did not resolve to a replacement node.');
      }

      node.detachSelf();
      if (this.selectedNode === node) {
        this.setSelected(replacement);
      }
    } catch (cause) {
      throw new Error('The prefab was saved, but its replacement could not be displayed. Reopen the scene.', { cause });
    }
  }

  async instantiatePrefab(subSceneId: number, parent: SceneNode) {
    const { descriptor: parentDescriptor, modifierNode } = parent.getParentDescriptor()

    const payload = {
      ...parentDescriptor,
      subSceneId,
    }

    const sceneId = modifierNode?.modifierNode?.sceneId ?? parent.sceneId

    const response = await Http.post<unknown, NodesResponse2>(`/api/tree-nodes/${sceneId}`, payload)

    if (!response.ok) {
      const error = await response.body().catch(() => null) as { message?: string } | null;
      throw new Error(error?.message ?? 'Could not place the prefab.');
    }

    const body = await response.body();
    this.processNodeResponse(body, parent);
    if (!await this.createTree(body.root.id, body.root.sceneId, parent)) {
      throw new Error('The prefab was saved, but its scene hierarchy could not be displayed. Reopen the scene.');
    }
  }

  private createNode(
    id: number,
    sceneId: number,
    object: SceneObjectInterface,
    modifierNode?: ModifierNode,
    parentModifierNode?: SceneNode,
    parent?: SceneNode,
  ): SceneNode {
    const node = new SceneNode(id, sceneId, object, this)

    runInAction(() => {
      node.modifierNode = modifierNode
      node.parentModifierNode = parentModifierNode
    })

    if (parent) {
      // parent.autosave = false;
      parent.addNode(node)
      // parent.autosave = true;
    }

    return node
  }

  toDescriptor(): SceneDescriptor {
    return ({
      id: this.id,
      name: this.name,
      rootNodeId: this.rootStack[0].id,
    })
  }

  setSelected(node: SceneNode | null) {
    runInAction(() => {
      this.selectedNode = node;

      if (node) {
        store.selectItem(null);
      }
    })
  }

  renderScene() {
    this.removeScene()

    if (this.root) {
      store.mainView.addSceneNode(this.root.renderNode);
      store.mainView.clock.restart();

      this.renderedScene = this.root
    }
  }

  removeScene() {
    if (this.renderedScene) {
      store.mainView.removeSceneNode(this.renderedScene.renderNode)
      this.renderedScene = undefined
    }
  }

  removeNode(node: SceneNode, deletedNodeIds: number[]) {
    const deleted = new Set(deletedNodeIds);
    const nodes = this.getNodesMap(node.actualSceneId);
    for (const id of deleted) {
      nodes.delete(id);
    }
    for (const entry of nodes.values()) {
      if (isModifierNode(entry)) {
        for (const modification of entry.modifications.values()) {
          modification.addedNodes = modification.addedNodes.filter((id) => !deleted.has(id));
        }
      } else if (entry.children) {
        entry.children = entry.children.filter((id) => !deleted.has(id));
      }
    }

    if (this.selectedNode === node || this.selectedNode?.isAncestor(node)) {
      this.selectedNode = null;
    }
    node.detachSelf();
  }

  async addChild(
    component: { type: ComponentType, props: PropsBase } | undefined,
    name: string,
    parent: SceneNode,
  ) {
    const { descriptor: parentDescriptor, modifierNode } = parent.getParentDescriptor()

    const payload = {
      ...parentDescriptor,
      name,
      component: component
        ? {
          type: component.type,
          props: component.props.toDescriptor(false),
        }
        : undefined,
    }

    const sceneId = modifierNode?.modifierNode?.sceneId ?? parent.sceneId

    const response = await Http.post<unknown, NodesResponse2>(`/api/scene-objects/${sceneId}`, payload);

    if (response.ok) {
      const body = await response.body();

      this.processNodeResponse(body, parent)

      const subtree = this.createTree(body.root.id, body.root.sceneId, parent)

      return subtree
    }
  }

  saveChanges = async () => {
    if (this.id < 0) {
      await Http.post('/api/scenes', this.toDescriptor())
    }
    else {
      await Http.patch(`/api/scenes/${this.id}`, this.toDescriptor())
    }
  }

  addNewItem(type: SceneItemType) {
    runInAction(() => {
      const parent: SceneNode | undefined = this.selectedNode ?? this.root

      if (parent) {
        parent.newItemType = type;
      }
    })
  }
}

export default Scene;
