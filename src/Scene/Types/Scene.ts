import { comparer, observable, runInAction } from 'mobx';
import { transformProperties } from '../../Properties/Components';
import {
  patchProperty, propertyDefinition, propertyValue, rebaseDescriptor, removeProperty, snapshot,
} from '../../Properties/Editing';
import { store } from '../../State/store';
import Http from '../../Http/src';
import SaveQueue from '../../State/SaveQueue';
import confirmSceneDiscard from '../../State/confirmSceneDiscard';
import { isTreeNodeDescriptor, type SceneDescriptor } from './Types';
import type {
  ItemResponse,
  ModificationEntry,
  NodeId,
  ComponentPropertyInput, ComponentPropertyOptions, ComponentPropertyTarget, ComponentPropertyValue, PropertyEdit,
  NodesResponse2, SceneId, SceneInterface, SceneItemType, SceneObjectDescriptor,
  SceneObjectInterface, SceneObjectModifications, TransformChannel, TransformPropsDescriptor, TreeNodeDescriptor,
} from './Types';
import SceneNode, { type ParentDescriptor } from './SceneNode';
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
import type AnimationPlayer from '../../Animation/AnimationPlayer';
import {
  changedFields, inheritanceLayers, modifierChain, placementLayers, resolveFields, resolvedOverrides,
  type ModifierEntry, type FieldUpdate,
} from '../../Properties/Inheritance';

class PrefabPathConflict extends Error {
  constructor(modifier: ModifierNode, pathId: number) {
    super(`Prefab instance ${modifier.id} in scene ${modifier.sceneId} has multiple nodes at path ${pathId}. `
      + 'Open the source prefab and resolve the conflicting placements before editing this scene.');
  }
}

type OverrideKey = { key: ComponentType, propertyPath?: string }
type OverrideAddress = { modifierNodeId: number, sceneId: number, pathId: number }
type OverrideTarget = { nodeId: number, sceneId: number }
type OverrideValue = SceneObjectModifications[string] | null
type OverrideExpectation = { target: OverrideTarget, previous: OverrideValue }
type OverrideOperation =
  | { change: { key: ComponentType, value: unknown, previous: unknown, target?: OverrideTarget } }
  | { apply: OverrideKey & OverrideTarget & { expected?: { previous: OverrideValue } } }
  | { replayApply: { token: string, direction: 'undo' | 'redo' } }
  | { remove: OverrideKey & { expected?: OverrideExpectation } }
  | { source: OverrideKey & OverrideAddress & {
    expected: { target: OverrideTarget, source: OverrideValue, destination: OverrideValue }
  } }
  | { replayTransfer: { token: string, direction: 'undo' | 'redo' } }

type OverrideResult = {
  modifications: SceneObjectModifications,
  base?: ComponentPropsDescriptor | string,
  sourceModifications?: SceneObjectModifications,
  projectNames?: { sceneName: string; items: { id: number; name: string }[] },
  applyToken?: string,
  transferToken?: string,
}

type TransformEdit = {
  kind: 'transform';
  objectId: number;
  channel: TransformChannel;
  axis: 0 | 1 | 2 | undefined;
  before: number[];
  after: number[];
};

type OverrideEditLocation = {
  address: OverrideAddress;
  target: OverrideTarget;
  objectId: number;
  componentType: ComponentType;
};

type OverrideEdit = OverrideEditLocation & {
  kind: 'override';
  before: OverrideValue;
  after: OverrideValue;
};

type ApplyOverrideEdit = OverrideEditLocation & {
  kind: 'apply-override';
  token: string;
};

type TransferOverrideEdit = OverrideEditLocation & {
  kind: 'transfer-override';
  destination: OverrideAddress;
  token: string;
};

type SavedProperty = { value: unknown } | null;

type ComponentPropertyEdit = {
  kind: 'component-property';
  objectId: number;
  componentType: ComponentType;
  changes: { path: readonly string[]; before: SavedProperty; after: SavedProperty }[];
};

type FieldState = { value: ComponentPropertyValue; override: boolean };

type ComponentPropertyDraft = {
  field: object;
  key: string;
  objectId: number;
  componentType: ComponentType;
  path: readonly string[];
  value: SavedProperty;
  defaultValue: ComponentPropertyValue;
  placement?: OverrideEditLocation & { modifier: ModifierNode };
  scope: string;
  read: () => FieldState;
  confirmed: { state: FieldState };
  next: FieldState;
  write: (state: FieldState) => void;
};

type ComponentPresenceEdit = {
  kind: 'component-presence';
  added: boolean;
  objectId: number;
  componentType: ComponentType;
  props: ComponentPropsDescriptor;
  restoreToken?: string;
};

type ReparentEdit = {
  kind: 'reparent';
  sceneId: number;
  nodeId: number;
  before: ParentDescriptor;
  after: ParentDescriptor;
};

type RenameEdit = {
  kind: 'rename';
  sceneId: number;
  nodeId: number;
  objectId: number;
  before: string;
  after: string;
};

type SubtreeEdit = {
  kind: 'create' | 'delete' | 'place-prefab' | 'delete-prefab';
  sceneId: number;
  nodeId: number;
  parent: ParentDescriptor;
  token: string;
};

type ConversionResponse = NodesResponse2 & {
  item?: ItemResponse['item'];
  conversionToken?: string;
  removedItemId?: number;
};

type ConversionEdit = {
  kind: 'convert-prefab';
  sceneId: number;
  parent: ParentDescriptor;
  nodeId: number;
  modifierId: number;
  folder: FolderInterface;
  token: string;
};

type SubtreeResponse = NodesResponse2 & { historyToken?: string };
type DeleteResponse = { deletedNodeIds: number[]; historyToken?: string };
type ReplayResponse<T> = T & { historyToken: string };
type SceneEdit = TransformEdit | ComponentPropertyEdit | ComponentPresenceEdit | OverrideEdit | ApplyOverrideEdit | TransferOverrideEdit | ReparentEdit | RenameEdit | ConversionEdit | SubtreeEdit;

type RecordedSceneEdit = SceneEdit & { label: string };

const transformLabels = { translate: 'Position', rotate: 'Rotation', scale: 'Scale' };

function propertyLabel(property: string) {
  const words = property.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return words.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function componentEditLabel(paths: readonly (readonly string[])[], componentType: ComponentType) {
  const [path] = paths;
  if (paths.length > 1) {
    return componentType === ComponentType.Light ? 'Change Light Settings' : 'Change Component Settings';
  }
  return 'Change ' + path.map(propertyLabel).join(' ');
}

function overrideLabel(componentType: ComponentType, propertyPath?: string) {
  if (propertyPath) {
    return propertyLabel(propertyPath.split('.')[0]) + ' Override';
  }
  return propertyLabel(componentType) + ' Override';
}

type TransformGroup = {
  node: SceneNode;
  modifier?: ModifierNode;
  channel: TransformChannel;
  axis: 0 | 1 | 2 | undefined;
};

type TransformDraft = {
  group: TransformGroup;
  values: number[];
};

class Scene implements SceneInterface {
  id: number;

  @observable
  accessor name = '';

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

  private readonly placements = new Map<number, Set<SceneNode>>();

  private indexSubtree(root: SceneNode, add: boolean) {
    const pending = [root];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (!add) node.releaseBindings();
      const id = node.sceneObject.id;
      const entries = this.placements.get(id);
      if (add) {
        if (entries) entries.add(node);
        else this.placements.set(id, new Set([node]));
      } else if (entries) {
        entries.delete(node);
        if (!entries.size) this.placements.delete(id);
      }
      pending.push(...node.children);
    }
  }

  private readonly saves = new SaveQueue<string>();

  @observable.shallow
  private accessor sceneUndo: RecordedSceneEdit[] = [];

  @observable.shallow
  private accessor sceneRedo: RecordedSceneEdit[] = [];

  @observable
  accessor sceneHistoryPending = false;

  @observable.ref
  private accessor transformDraft: TransformDraft | undefined;

  @observable
  private accessor transformWrites = 0;

  @observable.ref
  private accessor propertyDraft: ComponentPropertyDraft | undefined;

  @observable
  private accessor propertyWrites = 0;

  private propertyTimer?: ReturnType<typeof setTimeout>;

  // Only one preview can be active. Placement-only adapters such as Light
  // also need feedback between commit and the saved override arriving.
  @observable.ref
  private accessor changedPreview: {
    field: object;
    componentType: ComponentType;
    path: readonly string[];
    commit(): boolean;
  } | undefined;

  private readonly savingOverrides = observable.map<object, ComponentPropertyDraft>(undefined, { deep: false });

  hasPendingOverride(field: object) {
    return this.changedPreview?.field === field || this.savingOverrides.get(field)?.next.override === true;
  }

  private activePropertyEdit?: {
    readonly before: FieldState;
    key: string;
    scope: string;
    path: readonly string[];
    cancel(): void;
    restore(): void;
    rebase(state: FieldState): void;
  };

  private readonly descriptorWrites = new Map<string, { requested: unknown; restore: boolean }>();

  private readonly latestPropertyDrafts = new Map<string, ComponentPropertyDraft>();

  private readonly pendingObjectWrites = observable.map<string, number>();

  private transformGroup?: TransformGroup;

  private transformTimer?: ReturnType<typeof setTimeout>;

  private readonly latestTransformDrafts = new Map<string, TransformDraft>();

  get transformSavePending() {
    return this.sceneHistoryPending || this.transformDraft !== undefined || this.transformWrites > 0;
  }

  private get propertySavePending() {
    return this.propertyDraft !== undefined || this.propertyWrites > 0;
  }

  get canUndoScene() {
    return !this.sceneHistoryPending && (!!this.changedPreview || this.sceneUndo.length > 0 || this.transformSavePending
      || this.propertySavePending || this.pendingObjectWrites.size > 0);
  }

  get canRedoScene() {
    return !this.changedPreview && !this.transformSavePending && !this.propertySavePending
      && this.pendingObjectWrites.size === 0 && this.sceneRedo.length > 0;
  }

  get undoSceneLabel() {
    const pending = this.changedPreview ?? this.propertyDraft;
    if (pending) {
      const { path, componentType } = pending;
      return 'Undo ' + componentEditLabel([path], componentType);
    }
    if (this.transformDraft) {
      const { channel, modifier } = this.transformDraft.group;
      return 'Undo Change ' + transformLabels[channel] + (modifier ? ' Override' : '');
    }
    if (!this.sceneHistoryPending && (this.transformWrites || this.propertyWrites || this.pendingObjectWrites.size)) {
      return 'Undo scene edit';
    }
    const edit = this.sceneUndo.at(-1);
    return edit ? 'Undo ' + edit.label : 'Undo scene edit';
  }

  get redoSceneLabel() {
    const edit = this.sceneRedo.at(-1);
    return edit ? 'Redo ' + edit.label : 'Redo scene edit';
  }

  get saveErrors(): ReadonlyMap<string, string> {
    return this.saves.errors;
  }

  private treeNavigation = 0;

  get pendingSaves(): Promise<void> {
    this.flushPropertyWrites();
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
    const key = `base:${sceneObjectId}:${type}`;
    const object = this.objects.get(sceneObjectId);
    const label = object?.descriptor.name ?? 'scene object';
    const failure = `Could not save changes to "${label}".`;
    const requested = snapshot(descriptor);
    if (type === ComponentType.Self) {
      this.finishPropertyEdits();
      return this.saves.enqueue(key, failure, () => this.persistObjectComponent(sceneObjectId, type, requested));
    }
    return this.queueDescriptor(key, sceneObjectId, type, requested, failure,
      () => object?.components.get(type),
      value => this.persistObjectComponent(sceneObjectId, type, value as ComponentPropsDescriptor));
  }

  private queueDescriptor(
    scope: string, objectId: number, type: ComponentType, requested: unknown, failure: string,
    saved: () => unknown, persist: (value: unknown) => Promise<void>, node?: SceneNode,
  ) {
    // Capture ownership now. Earlier writes may have completed by the time the
    // queue runs, and a preview can be cancelled or committed independently.
    const paths: (readonly string[])[] = [];
    for (const draft of this.latestPropertyDrafts.values()) {
      if (draft.scope === scope && comparer.structural(draft.read().value, draft.next.value)) paths.push(draft.path);
    }
    const preview = this.activePropertyEdit;
    if (preview?.scope === scope) paths.push(preview.path);
    if (type === ComponentType.Transform) {
      for (const { group } of this.latestTransformDrafts.values()) {
        if (node ? group.node === node : !group.modifier && group.node.sceneObject.id === objectId) {
          paths.push([group.channel]);
        }
      }
    }
    this.flushPropertyWrites();
    const prior = this.descriptorWrites.get(scope);
    const write = { requested, restore: prior?.restore ?? false };
    this.descriptorWrites.set(scope, write);
    return this.saves.enqueue(scope, failure, async () => {
      try {
        const current = saved();
        const value = prior || paths.length
          ? rebaseDescriptor(prior ? prior.requested : current, requested, current, paths)
          : requested;
        await persist(value ?? (node ? null : {}));
      } catch (error) {
        const latest = this.descriptorWrites.get(scope);
        if (latest) latest.restore = true;
        throw error;
      } finally {
        if (this.descriptorWrites.get(scope) === write) {
          this.descriptorWrites.delete(scope);
          if (write.restore) this.restoreDescriptor(scope, objectId, type, node);
        }
      }
    }, false);
  }

  private restoreDescriptor(scope: string, objectId: number, type: ComponentType, node?: SceneNode) {
    if (node && !this.isOpenPlacement(node)) return;
    this.rebuildSceneObject(objectId, type, false, node);
    runInAction(() => {
      for (const draft of this.latestPropertyDrafts.values()) {
        if (draft.scope !== scope) continue;
        draft.confirmed.state = draft.read();
        draft.write(draft.next);
      }
      if (this.activePropertyEdit?.scope === scope) this.activePropertyEdit.restore();
      if (type === ComponentType.Transform) {
        for (const draft of this.latestTransformDrafts.values()) {
          if (node ? draft.group.node === node : draft.group.node.sceneObject.id === objectId) {
            this.applyTransformDraft(draft);
          }
        }
      }
    });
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

  async setComponentPresence(node: SceneNode, componentType: ComponentType, props: ComponentPropsDescriptor | null) {
    if (this.sceneHistoryPending || node.scene !== this || !node.sceneObject.isTopLevel || node.modifierNode
      || componentType === ComponentType.Transform || componentType === ComponentType.Self) {
      return;
    }
    const objectId = node.sceneObject.id;
    const added = props !== null;
    const wasSavingProperty = this.propertySavePending;
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('component-presence', 'Could not save the component change.', async () => {
        if (wasSavingProperty && this.saves.errors.has('component-property-edit')) {
          throw new Error('Resolve the component property save failure first.');
        }
        const saved = this.objects.get(objectId)?.components.get(componentType);
        const snapshot = props ?? saved;
        if (!snapshot || (added && saved)) {
          throw new Error('The component is already in the requested state.');
        }
        const edit: ComponentPresenceEdit = { kind: 'component-presence', added, objectId, componentType, props: snapshot };
        await this.persistComponentPresence(edit, false);
        this.refreshSavedObject(objectId, componentType, true);
        const verb = added ? 'Add' : 'Remove';
        this.recordSceneEdit(edit, verb + ' ' + propertyLabel(componentType));
      }, false);
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async persistComponentPresence(edit: ComponentPresenceEdit, reverting: boolean) {
    const { objectId, componentType, props, restoreToken } = edit;
    const object = this.objects.get(objectId);
    if (!object || this.saves.unsaved.has(`base:${objectId}:${componentType}`)) {
      throw new Error('Resolve the unsaved component changes first.');
    }
    const adding = edit.added !== reverting;
    const response = await Http.put<unknown, { restoreToken?: string }>(
      `/api/scene-objects/${objectId}/components/${componentType}/presence`, {
        previous: adding ? null : props,
        value: adding ? props : null,
        ...(adding && restoreToken && { restoreToken }),
      },
    );
    if (!response.ok) {
      throw new Error(await response.errorMessage('The component change was rejected.'));
    }
    edit.restoreToken = (await response.body()).restoreToken;
    if (adding) {
      object.components.set(componentType, props);
    } else {
      object.components.delete(componentType);
    }
    object.descriptor = { ...object.descriptor, components: [...object.components.keys()] };
  }

  isOpenPlacement(node: SceneNode) {
    if (node.scene !== this) return false;
    for (let current = node; current !== this.root; current = current.parent) {
      if (!current.parent?.children.includes(current)) return false;
    }
    return true;
  }

  private bindProperty<T extends ComponentPropertyValue>(node: SceneNode, target: ComponentPropertyTarget<T>) {
    const { componentType, field } = target;
    const path = [...target.path];
    if (this.sceneHistoryPending || !this.isOpenPlacement(node) || !path.length
      || (target.owner && target.owner !== node.sceneObject.components[componentType])
      || path.some(part => !part || part.includes('.') || part === '__proto__')
      || !this.objects.get(node.sceneObject.id)?.components.has(componentType)) return;

    const base = node.sceneObject.isTopLevel && !node.modifierNode;
    const modifier = base ? undefined : node.getTopLevelModifierNode()?.modifierNode;
    const definition = propertyDefinition(componentType, path);
    if (!base && (!modifier || definition?.overridable === false)) return;
    const objectId = node.sceneObject.id;
    const placement = modifier && {
      modifier, address: Scene.overrideAddress(node, modifier), objectId, componentType,
      target: { nodeId: node.id, sceneId: node.sceneId },
    };
    const key = JSON.stringify([objectId, componentType, path, placement?.address]);
    const scope = placement
      ? Scene.overrideSaveKey(placement.address, componentType)
      : `base:${objectId}:${componentType}`;
    const read = () => ({ value: snapshot(field.get()), override: field.override ?? false });
    // A batch must validate before it cancels the current preview. Use the
    // pre-gesture value when the batch also targets that field.
    const before = this.activePropertyEdit?.key === key ? this.activePropertyEdit.before : read();
    // Concurrent writes to this exact placement and path share a rollback point.
    // Only successful writes advance it, even if a newer draft is already visible.
    const pending = this.latestPropertyDrafts.get(key);
    const confirmed = pending?.confirmed ?? { state: before };
    const write = (state: FieldState) => field.replace(snapshot(state.value) as T, state.override);
    const defaultValue = snapshot(target.defaultValue);

    function prepare(value: T): ComponentPropertyDraft | undefined {
      if (target.validate && !target.validate(value)) return;
      if (placement && value === undefined) return;
      let converted;
      try {
        converted = propertyValue(definition, value);
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) return;
        throw error;
      }
      return {
        field, key, scope, objectId, componentType, path, defaultValue, placement, confirmed, read, write,
        next: { value: converted.live, override: !!placement },
        value: converted.stored === undefined ? null : { value: converted.stored },
      };
    }

    // Invalid removals reject the batch. An already inherited field is a no-op.
    function prepareRemoval(fields: ReturnType<typeof resolveFields>): ComponentPropertyDraft | null | undefined {
      if (!placement || !definition?.overridable) return;
      const resolved = fields.get(path.join('.'));
      // Light adapters store membership on the placement. A pending edit on
      // this path takes precedence over the last confirmed placement data.
      const local = pending?.next.override ?? field.override ?? resolved?.local;
      if (!local) return null;
      const inherited = resolved?.local ? resolved.inherited : resolved?.value;
      let value: ComponentPropertyValue;
      try {
        const decoded = inherited === undefined ? definition.defaultValue : definition.codec.decode(inherited);
        value = decoded as ComponentPropertyValue;
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) return;
        throw error;
      }
      return {
        field, key, scope, objectId, componentType, path, defaultValue, placement, confirmed, read, write,
        next: { value, override: false }, value: null,
      };
    }
    return { key, scope, path, definition, before, confirmed, prepare, prepareRemoval, read, write };
  }

  beginPropertyEdit<T extends ComponentPropertyValue>(
    node: SceneNode, target: ComponentPropertyTarget<T>, mode: 'live' | 'deferred' = 'live',
  ): PropertyEdit<T> | undefined {
    this.finishPropertyEdits();
    const binding = this.bindProperty(node, target);
    if (!binding) return;
    const component = node.sceneObject.components[target.componentType];
    let before: FieldState = binding.before;
    let draft: ComponentPropertyDraft | undefined;
    const live = mode === 'live';
    // Reuse the same identity across keystrokes. Only a transition to or
    // from a changed value needs to invalidate the toolbar.
    const preview = {
      field: target.field, componentType: target.componentType, path: binding.path,
      commit: () => {
        if (!current() || !draft || !this.isOpenPlacement(node)
          || comparer.structural(before.value, draft.next.value)) {
          active.cancel();
          return false;
        }
        this.activePropertyEdit = undefined;
        this.stageProperties([draft], 'discrete', live && before.override === draft.next.override);
        runInAction(() => { this.changedPreview = undefined; });
        return true;
      },
    };
    const updatePreview = () => {
      const changed = draft && !comparer.structural(before.value, draft.next.value);
      runInAction(() => { this.changedPreview = changed ? preview : undefined; });
    };
    const active = {
      get before() { return before; },
      key: binding.key, scope: binding.scope, path: binding.path,
      restore: () => {
        before = binding.read();
        binding.confirmed.state = this.latestPropertyDrafts.get(binding.key)?.confirmed.state ?? before;
        if (draft) {
          if (live) binding.write({ value: draft.next.value, override: before.override });
          updatePreview();
        }
      },
      rebase: (state: FieldState) => {
        const membershipChanged = before.override !== state.override;
        before = state;
        if (!draft || !live) runInAction(() => binding.write(before));
        else if (membershipChanged) {
          const value = draft.next.value;
          runInAction(() => binding.write({ value, override: before.override }));
        }
        updatePreview();
      },
      cancel: () => {
        if (this.activePropertyEdit !== active) return;
        this.activePropertyEdit = undefined;
        runInAction(() => {
          this.changedPreview = undefined;
          if (draft && live) binding.write(before);
        });
      },
    };
    this.activePropertyEdit = active;
    const current = () => this.activePropertyEdit === active && !this.sceneHistoryPending
      && node.sceneObject.components[target.componentType] === component;
    return {
      preview: value => {
        if (!current()) return false;
        const candidate = binding.prepare(value);
        if (!candidate) return false;
        draft = candidate;
        runInAction(() => {
          if (live) candidate.write({ value: candidate.next.value, override: before.override });
          updatePreview();
        });
        return true;
      },
      // The editor has silently changed the live object since beginPropertyEdit.
      // Use the original binding for rollback, even on the first placement edit.
      previewApplied: () => {
        if (!live || !current()) return false;
        const candidate = binding.prepare(target.field.get());
        if (!candidate) {
          const value = draft ? draft.next.value : before.value;
          runInAction(() => binding.write({ value, override: before.override }));
          return false;
        }
        draft = candidate;
        if ((target.field.override ?? false) !== before.override) {
          runInAction(() => candidate.write({ value: candidate.next.value, override: before.override }));
        }
        updatePreview();
        return true;
      },
      cancel: active.cancel,
      commit: preview.commit,
    };
  }

  setComponentProperty<T extends ComponentPropertyValue>(
    node: SceneNode, options: ComponentPropertyOptions<T>, value: T,
  ): void {
    this.queueComponentProperties(
      node, options.componentType, [{ ...options, value }], options.grouping, options.previewApplied,
    );
  }

  setComponentProperties<T extends ComponentPropertyValue>(
    node: SceneNode, componentType: ComponentType, edits: ComponentPropertyInput<T>[],
  ): void {
    this.queueComponentProperties(node, componentType, edits, 'discrete');
  }

  private queueComponentProperties<T extends ComponentPropertyValue>(
    node: SceneNode, componentType: ComponentType, edits: ComponentPropertyInput<T>[],
    grouping: ComponentPropertyOptions<T>['grouping'], previewApplied = false,
  ) {
    if (!edits.length) return;
    const drafts: ComponentPropertyDraft[] = [];
    const paths = edits.length > 1 ? new Set<string>() : undefined;
    const removing = edits.some(edit => edit.removeOverride);
    let changed = previewApplied;
    let fields: ReturnType<typeof resolveFields> | undefined;
    for (const edit of edits) {
      if ('componentType' in edit && edit.componentType !== componentType) return;
      const binding = this.bindProperty(node, { ...edit, componentType });
      if (!binding || paths?.has(binding.key) || (removing && !binding.definition)) return;
      paths?.add(binding.key);
      if (edit.removeOverride) {
        if ('value' in edit) return;
        fields ??= resolveFields(componentType, this.objects.get(node.sceneObject.id)?.components.get(componentType),
          placementLayers(node));
        const removal = binding.prepareRemoval(fields);
        if (removal === undefined) return;
        if (removal === null) continue;
        // Removing membership is an edit even if the effective value is unchanged.
        changed = true;
        drafts.push(removal);
      } else {
        const draft = binding.prepare(edit.value);
        if (!draft) return;
        changed ||= !comparer.structural(binding.before.value, draft.next.value);
        drafts.push(draft);
      }
    }
    if (!drafts.length) return;
    this.activePropertyEdit?.cancel();
    if (changed) this.stageProperties(drafts, grouping, previewApplied);
  }

  private stageProperties(
    drafts: ComponentPropertyDraft[], grouping: ComponentPropertyOptions<ComponentPropertyValue>['grouping'],
    previewApplied: boolean,
  ) {
    const [first] = drafts;
    if (grouping === 'discrete' || this.propertyDraft?.key !== first.key) {
      this.finishPropertyEdits();
    }
    for (const draft of drafts) this.latestPropertyDrafts.set(draft.key, draft);
    if (first.placement) {
      runInAction(() => {
        // A grouped draft can be superseded by another control for the same path.
        if (this.propertyDraft) this.savingOverrides.delete(this.propertyDraft.field);
        for (const draft of drafts) this.savingOverrides.set(draft.field, draft);
      });
    }
    if (grouping === 'discrete') {
      this.saveComponentPropertyDrafts(drafts);
    } else {
      runInAction(() => { this.propertyDraft = first; });
      clearTimeout(this.propertyTimer);
      if (grouping === 'typing') {
        this.propertyTimer = setTimeout(() => this.flushComponentPropertyDraft(), 250);
      }
    }
    if (!previewApplied) {
      runInAction(() => {
        for (const draft of drafts) draft.write(draft.next);
      });
    }
  }

  // A late blur or unmount must not finish another control's edit.
  finishComponentPropertyEdit(field: object) {
    if (this.propertyDraft?.field === field) this.flushComponentPropertyDraft();
  }

  private flushComponentPropertyDraft() {
    clearTimeout(this.propertyTimer);
    const draft = this.propertyDraft;
    if (draft) {
      runInAction(() => { this.propertyDraft = undefined; });
      this.saveComponentPropertyDrafts([draft]);
    }
  }

  private savedComponentProperty(objectId: number, type: ComponentType, path: readonly string[]): SavedProperty {
    const component = this.objects.get(objectId)?.components.get(type);
    if (!component) {
      throw new Error('The scene object no longer has this component.');
    }
    let value: unknown = component;
    for (const part of path) {
      if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, part)) {
        return null;
      }
      value = (value as Record<string, unknown>)[part];
    }
    return value === undefined ? null : { value };
  }

  private async persistComponentProperties(
    { objectId, componentType, changes }: ComponentPropertyEdit, reverting: boolean,
  ) {
    if (this.saves.unsaved.has(`base:${objectId}:${componentType}`)) {
      throw new Error('Resolve the unsaved component changes first.');
    }
    const updates = changes.map(({ path, before, after }) => ({
      path, previous: reverting ? after : before, value: reverting ? before : after,
    }));
    const url = `/api/scene-objects/${objectId}/components/${componentType}`;
    const response = await Http.patch<unknown, ComponentPropsDescriptor>(
      updates.length === 1 ? `${url}/property` : `${url}/properties`,
      updates.length === 1 ? updates[0] : { changes: updates },
    );
    if (!response.ok) {
      throw new Error(await response.errorMessage('The component property save was rejected.'));
    }
    const props = await response.body();
    this.objects.get(objectId)?.components.set(componentType, props);
  }

  private async persistPropertyDrafts(drafts: ComponentPropertyDraft[]) {
    const [{ objectId, componentType, placement }] = drafts;
    if (placement) {
      const { address, modifier, target } = placement;
      if (this.saves.unsaved.has(Scene.overrideSaveKey(address, componentType))) {
        throw new Error('Resolve the unsaved override first.');
      }
      const before = this.savedOverride(modifier, address.pathId, componentType);
      if (typeof before === 'string') throw new Error('Expected component overrides.');
      let overrides = before ?? {};
      for (const draft of drafts) {
        overrides = draft.value === null
          ? removeProperty(overrides, draft.path)
          : patchProperty(overrides, draft.path, draft.value.value);
      }
      const after = Object.keys(overrides).length ? overrides : null;
      if (comparer.structural(before, after)) return;
      const edit: OverrideEdit = { kind: 'override', address, target, objectId, componentType, before, after };
      const saved = await this.persistOverrideEdit(edit, modifier, false);
      edit.after = saved[componentType] ?? null;
      this.recordSceneEdit(edit, 'Change ' + overrideLabel(componentType));
      return;
    }

    const changes = drafts.map(({ path, value, defaultValue }) => {
      const before = this.savedComponentProperty(objectId, componentType, path);
      return { path, before, after: before === null && comparer.structural(value?.value, defaultValue) ? null : value };
    });
    if (changes.some(({ before, after }) => !comparer.structural(before, after))) {
      const edit: ComponentPropertyEdit = { kind: 'component-property', objectId, componentType, changes };
      await this.persistComponentProperties(edit, false);
      this.recordSceneEdit(edit, componentEditLabel(changes.map(({ path }) => path), componentType));
    }
  }

  private saveComponentPropertyDrafts(drafts: ComponentPropertyDraft[]) {
    const [{ objectId, componentType }] = drafts;
    runInAction(() => { this.propertyWrites++; });
    void this.saves.enqueue('component-property-edit', 'Could not save the component properties.', async () => {
      try {
        await this.persistPropertyDrafts(drafts);
        for (const draft of drafts) draft.confirmed.state = draft.next;
      } catch (error) {
        runInAction(() => {
          for (const draft of drafts) {
            if (this.latestPropertyDrafts.get(draft.key) !== draft
              || !this.objects.get(objectId)?.components.has(componentType)) continue;
            // A legacy setter may have changed this same field after capture.
            if (this.descriptorWrites.has(draft.scope) && this.activePropertyEdit?.key !== draft.key
              && !comparer.structural(draft.read().value, draft.next.value)) continue;
            let state = draft.confirmed.state;
            if (!draft.placement) {
              const saved = this.savedComponentProperty(objectId, componentType, draft.path);
              const value = saved === null ? draft.defaultValue : saved.value as ComponentPropertyValue;
              state = { value, override: false };
            }
            if (this.activePropertyEdit?.key === draft.key) this.activePropertyEdit.rebase(state);
            else draft.write(state);
          }
        });
        throw error;
      } finally {
        runInAction(() => {
          for (const draft of drafts) {
            if (this.latestPropertyDrafts.get(draft.key) === draft) this.latestPropertyDrafts.delete(draft.key);
            if (this.savingOverrides.get(draft.field) === draft) this.savingOverrides.delete(draft.field);
          }
          this.propertyWrites--;
        });
      }
    }, false);
  }

  setTransformAxis(node: SceneNode, channel: TransformChannel, axis: 0 | 1 | 2, value: number): void {
    this.setTransformDraft(node, channel, axis, [value]);
  }

  finishTransformAxis(node: SceneNode, channel: TransformChannel, axis: 0 | 1 | 2) {
    const group = this.transformGroup;
    if (group?.node !== node || group.channel !== channel || group.axis !== axis) return;
    this.transformGroup = undefined;
    this.flushTransformDraft();
  }

  setTransformPosition(node: SceneNode, position: [number, number, number]): void {
    this.setTransformDraft(node, 'translate', undefined, position);
  }

  finishTransformPosition(node: SceneNode, restore?: [number, number, number]): void {
    this.finishTransformVector(node, 'translate', restore);
  }

  setTransformRotation(node: SceneNode, rotation: [number, number, number]): void {
    this.setTransformDraft(node, 'rotate', undefined, rotation);
  }

  finishTransformRotation(node: SceneNode, restore?: [number, number, number]): void {
    this.finishTransformVector(node, 'rotate', restore);
  }

  private finishTransformVector(node: SceneNode, channel: TransformChannel, restore?: [number, number, number]) {
    const group = this.transformDraft?.group;
    if (group?.node === node && group.channel === channel && group.axis === undefined) {
      if (restore) {
        this.setTransformDraft(node, channel, undefined, restore);
      }
      this.transformGroup = undefined;
      this.flushTransformDraft();
    }
  }

  private setTransformDraft(
    node: SceneNode, channel: TransformChannel, axis: 0 | 1 | 2 | undefined, values: number[],
  ): void {
    if (this.sceneHistoryPending || !this.isOpenPlacement(node) || !values.every(Number.isFinite)) {
      return;
    }
    const base = node.sceneObject.isTopLevel && !node.modifierNode;
    const modifier = base ? undefined : node.getTopLevelModifierNode()?.modifierNode;
    if (!base && !modifier) {
      return;
    }
    const transform = node.sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
    const current = transform?.[channel].get();
    const indices = axis === undefined ? [0, 1, 2] : [axis];
    if (!current || indices.every((index, i) => current[index] === values[i])) {
      return;
    }

    if (this.transformGroup?.node !== node || this.transformGroup.channel !== channel || this.transformGroup.axis !== axis) {
      this.finishPropertyEdits();
      this.transformGroup = { node, modifier, channel, axis };
    }

    const draft = { group: this.transformGroup, values };
    this.latestTransformDrafts.set(this.transformKey(draft.group), draft);
    runInAction(() => { this.transformDraft = draft; });
    this.applyTransformDraft(draft);

    clearTimeout(this.transformTimer);
    if (axis !== undefined) {
      this.transformTimer = setTimeout(() => this.flushTransformDraft(), 250);
    }
  }

  finishPropertyEdits(): void {
    this.activePropertyEdit?.cancel();
    this.flushPropertyWrites();
  }

  private flushPropertyWrites() {
    this.transformGroup = undefined;
    this.flushTransformDraft();
    this.flushComponentPropertyDraft();
  }

  private transformKey({ node, modifier, channel, axis }: TransformGroup): string {
    const target = modifier
      ? Scene.overrideSaveKey(Scene.overrideAddress(node, modifier), ComponentType.Transform)
      : `base:${node.sceneObject.id}`;
    return `${target}:${channel}:${axis}`;
  }

  private applyTransformDraft({ group: { node, modifier, channel, axis }, values }: TransformDraft) {
    const transform = node.sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
    if (transform) {
      const axes = axis === undefined ? values : [...transform[channel].get()];
      if (axis !== undefined) {
        axes[axis] = values[0];
      }
      node.sceneObject.updateComponent(ComponentType.Transform, { [channel]: axes }, modifier !== undefined);
    }
  }

  private flushTransformDraft() {
    clearTimeout(this.transformTimer);
    const draft = this.transformDraft;
    if (!draft) {
      return;
    }

    const { group, values } = draft;
    const { node, channel, axis } = group;
    const objectId = node.sceneObject.id;
    const key = this.transformKey(group);
    runInAction(() => {
      this.transformDraft = undefined;
      this.transformWrites++;
    });

    let restorePreview = false;
    const save = this.saves.enqueue('transform-edit', 'Could not save the transform.', async () => {
      if (group.modifier) {
        restorePreview = !await this.saveTransformOverride(node, group.modifier, channel, axis, values);
        return;
      }
      const before = await this.persistTransform(objectId, channel, axis, values);
      if (!comparer.structural(before, values)) {
        this.recordSceneEdit({ kind: 'transform', objectId, channel, axis, before, after: values }, 'Change ' + transformLabels[channel]);
      }
    }, false);
    void save.then(() => {
      if (this.latestTransformDrafts.get(key) === draft) {
        this.latestTransformDrafts.delete(key);
        if (restorePreview || this.saves.errors.has('transform-edit')) {
          const scope = group.modifier
            ? Scene.overrideSaveKey(Scene.overrideAddress(node, group.modifier), ComponentType.Transform)
            : `base:${objectId}:${ComponentType.Transform}`;
          const descriptor = this.descriptorWrites.get(scope);
          if (descriptor) descriptor.restore = true;
          else this.restoreDescriptor(scope, objectId, ComponentType.Transform, node);
        }
      }
      runInAction(() => { this.transformWrites--; });
    });
  }

  private recordSceneEdit(edit: SceneEdit, label: string) {
    runInAction(() => {
      this.sceneUndo.push({ ...edit, label });
      if (this.sceneUndo.length > 50) {
        this.sceneUndo.shift();
      }
      this.sceneRedo = [];
    });
  }

  async moveNode(node: SceneNode, newParent: SceneNode): Promise<void> {
    if (node.parent === newParent) {
      return;
    }
    if (this.sceneHistoryPending) {
      throw new Error('Wait for the current scene edit to finish.');
    }

    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    let moveError: Error | undefined;
    try {
      await this.saves.enqueue('scene-move', 'Could not move the scene node.', async () => {
        try {
          const move = await node.reparent(newParent);
          if (move) {
            this.recordSceneEdit({ kind: 'reparent', ...move }, 'Move ' + node.sceneObject.name.get());
          }
        } catch (error) {
          // Show initial move failures in the scene drop dialog.
          moveError = error instanceof Error ? error : new Error('Could not move the scene node.');
        }
      }, false);
      if (moveError) {
        throw moveError;
      }
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private beginObjectWrite(key: string) {
    runInAction(() => { this.pendingObjectWrites.set(key, (this.pendingObjectWrites.get(key) ?? 0) + 1); });
  }

  private endObjectWrite(key: string) {
    runInAction(() => {
      const count = this.pendingObjectWrites.get(key);
      if (count === 1) this.pendingObjectWrites.delete(key);
      else if (count) this.pendingObjectWrites.set(key, count - 1);
    });
  }

  async renameNode(node: SceneNode, name: string): Promise<void> {
    const after = name.trim();
    if (!after || this.sceneHistoryPending || !this.isOpenPlacement(node)
      || after === node.sceneObject.name.get()) return;

    const { sceneId, id: nodeId, sceneObject: { id: objectId } } = node;
    const object = this.objects.get(objectId);
    const modifier = node.getTopLevelModifierNode()?.modifierNode;
    if (!object || (!modifier && !node.sceneObject.isTopLevel)) return;
    const type = ComponentType.Self;
    const address = modifier && Scene.overrideAddress(node, modifier);
    const key = address ? Scene.overrideSaveKey(address, type) : `base:${objectId}:${type}`;
    const confirmedName = () => resolveFields(type, object.descriptor.name, placementLayers(node)).get('');
    this.finishPropertyEdits();
    this.beginObjectWrite(key);
    node.sceneObject.updateComponent(type, after, !!modifier);

    await this.saves.enqueue(key, 'Could not rename the scene node.', async () => {
      try {
        if (!this.isOpenPlacement(node)) throw new Error('The scene node is no longer open.');
        // Read the confirmed label after earlier saves settle, including any
        // intermediate prefab name beneath the editable placement.
        const prior = confirmedName();
        if (!prior || typeof prior.value !== 'string') throw new Error('The scene name is unavailable.');
        if (prior.value === after) return;
        if (address && modifier) {
          const edit: OverrideEdit = {
            kind: 'override', address, target: { nodeId, sceneId }, objectId, componentType: type,
            before: this.savedOverride(modifier, address.pathId, type), after,
          };
          await this.persistOverrideEdit(edit, modifier, false);
          this.recordSceneEdit(edit, 'Rename ' + prior.value);
        } else {
          const edit: RenameEdit = { kind: 'rename', sceneId, nodeId, objectId, before: prior.value, after };
          await this.persistRename(edit, false, node);
          this.recordSceneEdit(edit, 'Rename ' + prior.value);
        }
      } finally {
        this.endObjectWrite(key);
        // A later queued rename owns the visible label until it settles.
        if (!this.pendingObjectWrites.has(key) && this.isOpenPlacement(node)) {
          const confirmed = confirmedName();
          if (typeof confirmed?.value === 'string') {
            node.sceneObject.updateComponent(type, confirmed.value, confirmed.local);
          }
        }
      }
    }, false);
  }

  private async persistRename(edit: RenameEdit, reverting: boolean, optimistic?: SceneNode) {
    const { sceneId, nodeId, objectId } = edit;
    const descriptor = this.objects.get(objectId)?.descriptor;
    const expected = reverting ? edit.after : edit.before;
    if (!descriptor || descriptor.name !== expected) {
      throw new Error('The saved name has changed since this history step.');
    }
    for (const node of this.placements.get(objectId) ?? []) {
      if (node.sceneId !== sceneId || node.id !== nodeId || node.getTopLevelModifierNode()) continue;
      // During replay there is no optimistic label. Reject a stale history step.
      if (optimistic ? node === optimistic : node.sceneObject.name.get() === expected) {
        await this.persistObjectComponent(objectId, ComponentType.Self, {
          ...descriptor, name: reverting ? edit.before : edit.after,
        });
        return;
      }
    }
    throw new Error('The rename no longer matches the open scene hierarchy.');
  }

  private *openSceneNodes(sceneId: number) {
    const pending = this.root?.sceneId === sceneId ? [this.root] : [];
    for (let node = pending.pop(); node; node = pending.pop()) {
      yield node;
      pending.push(...node.children);
    }
  }

  private findHistoryParent(sceneId: number, parent: ParentDescriptor) {
    let destination: SceneNode | undefined;
    for (const node of this.openSceneNodes(sceneId)) {
      if (comparer.structural(node.getParentDescriptor().descriptor, parent)) {
        if (destination) {
          throw new Error('The attachment path matches multiple parents in the open scene hierarchy.');
        }
        destination = node;
      }
    }
    return destination;
  }

  private async replayReparent(edit: ReparentEdit, reverting: boolean) {
    const expectedParent = reverting ? edit.after : edit.before;
    const destinationParent = reverting ? edit.before : edit.after;
    let node: SceneNode | undefined;
    for (const entry of this.openSceneNodes(edit.sceneId)) {
      if (entry.actualSceneId === edit.sceneId && entry.actualNodeId === edit.nodeId) {
        if (node) {
          throw new Error('The moved node matches multiple nodes in the open scene hierarchy.');
        }
        node = entry;
      }
    }
    const destination = this.findHistoryParent(edit.sceneId, destinationParent);
    if (!node?.parent || !destination
      || !comparer.structural(node.parent.getParentDescriptor().descriptor, expectedParent)) {
      throw new Error('The move no longer matches the open scene hierarchy.');
    }
    await node.reparent(destination);
  }

  async stepSceneHistory(direction: 'undo' | 'redo'): Promise<void> {
    if (direction === 'undo' ? !this.canUndoScene : !this.canRedoScene) {
      return;
    }
    // A toolbar click may already have committed on blur. Direct commands
    // must commit the focused edit once before replaying the save queue.
    const preview = this.changedPreview;
    if (preview && !preview.commit()) return;
    const prior = this.sceneUndo.at(-1);
    const wasSaving = this.transformSavePending;
    const wasSavingProperty = this.propertySavePending;
    const pendingObjects = [...this.pendingObjectWrites.keys()];
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('scene-history', `Could not ${direction} the scene edit.`, async () => {
        if ((wasSaving && this.saves.errors.has('transform-edit'))
          || (wasSavingProperty && this.saves.errors.has('component-property-edit'))
          || pendingObjects.some((key) => this.saves.errors.has(key))) {
          return;
        }
        const from = direction === 'undo' ? this.sceneUndo : this.sceneRedo;
        const to = direction === 'undo' ? this.sceneRedo : this.sceneUndo;
        const edit = from.at(-1);
        if (!edit || (preview && edit === prior)) {
          return;
        }
        const reverting = direction === 'undo';
        let propagate: (() => void) | undefined;
        if (edit.kind === 'transform') {
          propagate = this.preparePropagation(edit.objectId, ComponentType.Transform);
          await this.persistTransform(
            edit.objectId, edit.channel, edit.axis, reverting ? edit.before : edit.after, reverting ? edit.after : edit.before,
          );
        } else if (edit.kind === 'component-property') {
          propagate = this.preparePropagation(edit.objectId, edit.componentType);
          await this.persistComponentProperties(edit, reverting);
        } else if (edit.kind === 'component-presence') {
          await this.persistComponentPresence(edit, reverting);
        } else if (edit.kind === 'rename') {
          propagate = this.preparePropagation(edit.objectId, ComponentType.Self);
          await this.persistRename(edit, reverting);
        } else if (edit.kind === 'override') {
          const { node, modifier } = this.findOverrideNode(edit);
          propagate = this.preparePropagation(edit.objectId, edit.componentType, node);
          await this.persistOverrideEdit(edit, modifier, reverting);
        } else if (edit.kind === 'apply-override') {
          propagate = this.preparePropagation(edit.objectId, edit.componentType);
          const { modifier } = this.findOverrideNode(edit);
          this.requireSavedPrefab(edit.objectId, edit.componentType);
          const result = await this.updateOverride(edit.address, { replayApply: { token: edit.token, direction } });
          this.updateAppliedOverrideCache(edit, modifier, result);
        } else if (edit.kind === 'transfer-override') {
          propagate = this.preparePropagation(edit.objectId, edit.componentType);
          await this.replayOverrideTransfer(edit, direction);
        } else if (edit.kind === 'reparent') {
          await this.replayReparent(edit, reverting);
        } else if (edit.kind === 'convert-prefab') {
          await this.replayConversion(edit, direction);
        } else {
          await this.replaySubtree(edit, reverting);
        }
        runInAction(() => {
          from.pop();
          to.push(edit);
        });
        if (edit.kind === 'component-presence') this.refreshSavedObject(edit.objectId, edit.componentType, true);
        propagate?.();
      }, false);
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async persistTransform(
    objectId: number, channel: TransformChannel, axis: 0 | 1 | 2 | undefined, values: number[], expected?: number[],
  ) {
    const type = ComponentType.Transform;
    if (this.saves.unsaved.has(`base:${objectId}:${type}`)) {
      throw new Error('Resolve the unsaved transform changes first.');
    }

    const transform = this.objects.get(objectId)?.components.get(type) as TransformPropsDescriptor | undefined;
    if (!transform) {
      throw new Error('The scene object no longer has a transform.');
    }
    const field = transformProperties.fields[channel];
    const axes = field.codec.decode(transform[channel] ?? field.defaultValue);
    const indices = axis === undefined ? [0, 1, 2] : [axis];
    const before = indices.map((index) => axes[index]);
    if (expected && !comparer.structural(before, expected)) {
      throw new Error('The saved transform has changed since this history step.');
    }
    if (!comparer.structural(before, values)) {
      indices.forEach((index, i) => { axes[index] = values[i]; });
      const path = [channel];
      await this.persistComponentProperties({
        kind: 'component-property', objectId, componentType: type,
        changes: [{ path, before: this.savedComponentProperty(objectId, type, path), after: { value: axes } }],
      }, false);
    }
    return before;
  }

  private static applyFields(target: SceneObjectInterface, type: ComponentType, fields: Iterable<FieldUpdate>) {
    const patches = new Map<boolean, Record<string, unknown> | string>();
    for (const { path, value, local } of fields) {
      if (type === ComponentType.Self) {
        patches.set(local, value as string);
      } else {
        const current = patches.get(local) as Record<string, unknown> | undefined;
        patches.set(local, patchProperty(current ?? {}, path.split('.'), snapshot(value)));
      }
    }
    for (const local of [false, true]) {
      const patch = patches.get(local);
      if (patch !== undefined) target.updateComponent(type, patch as ComponentPropsDescriptor | string, local);
    }
  }

  // Capture confirmed descriptors inside the serialized command, after earlier
  // saves settle. Diff against storage, never against live or preview values.
  private preparePropagation(objectId: number, type: ComponentType, only?: SceneNode) {
    const object = this.objects.get(objectId);
    if (!object) throw new Error('The base scene object is missing.');
    const base = () => type === ComponentType.Self ? object.descriptor.name : object.components.get(type);
    const fallback = (path: string) => {
      const definition = propertyDefinition(type, path.split('.'));
      return definition?.defaultValue;
    };
    const targets = Array.from(only ? [only] : this.placements.get(objectId) ?? [], node => {
      const layers = placementLayers(node);
      return { node, layers, before: resolveFields(type, base(), layers) };
    });
    return () => {
      try {
        for (const { node, layers, before } of targets) {
          const owner = layers.at(-1);
          if (owner) {
            const modifier = owner.entry.modifier;
            const key = Scene.overrideSaveKey({
              sceneId: modifier.sceneId, modifierNodeId: modifier.id, pathId: owner.pathId,
            }, type);
            if (this.pendingObjectWrites.has(key) || this.saves.unsaved.has(key)) continue;
          }
          const after = resolveFields(type, base(), layers);
          const target = node.sceneObject;
          Scene.applyFields(target, type, changedFields(before, after, fallback));
          if (type === ComponentType.AnimationPlayer) {
            const player = target.components[type] as AnimationPlayer;
            for (const [path, field] of after) {
              const prior = before.get(path);
              if (field.local && (!prior?.local || !comparer.structural(field.inherited, prior.inherited))) {
                const inherited = field.inherited === undefined ? fallback(path) : field.inherited;
                player.refreshInherited(path, snapshot(inherited));
              }
            }
          }
        }
      } catch {
        runInAction(() => {
          this.treeError = 'The edit was saved, but some fields could not refresh. Reopen the scene.';
        });
      }
    };
  }

  private refreshSavedObject(objectId: number, type: ComponentType, preserveOverrideDrafts = false) {
    try {
      this.rebuildSceneObject(objectId, type, preserveOverrideDrafts);
    } catch {
      runInAction(() => {
        this.treeError = 'The edit was saved, but the scene could not be refreshed. Reopen the scene.';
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

  getInheritedObject(node: SceneNode) {
    const base = this.objects.get(node.sceneObject.id);
    if (!base) return;
    const object = SceneObject.fromDescriptor(base.descriptor, base.components);
    const parents = placementLayers(node).filter(layer => !layer.local);
    for (const { type, updates } of resolvedOverrides(parents)) {
      Scene.applyFields(object, type, updates);
    }
    return object;
  }

  async createTree(rootNodeId: number, rootSceneId: number, parent?: SceneNode) {
    let root: SceneNode | undefined;

    type Ancestor = { key: string, parent?: Ancestor };
    type StackEntry = {
      ancestor?: Ancestor,
      nodeId: number,
      sceneId: number,
      parent?: SceneNode,
      modifiers: ModifierEntry[],
      parentModifierNode?: SceneNode,
    }

    const modifiers = modifierChain(parent)
    const attachment = parent && inheritanceLayers(parent.id, modifiers).find(({ entry, pathId }) =>
      entry.modifier.modifications.get(pathId)?.addedNodes.includes(rootNodeId));
    const parentModifierNode = attachment?.entry.node;
    if (attachment) modifiers.splice(attachment.index);

    let stack: StackEntry[] = [{
      nodeId: rootNodeId,
      sceneId: rootSceneId,
      parent,
      modifiers,
      parentModifierNode,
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

          const layers = inheritanceLayers(descriptor.id, modifiers);
          for (const { entry, pathId } of layers) {
            // Different outer placements can expand the same inner modifier.
            const paths = entry.paths ??= new Set<number>();
            if (paths.has(pathId)) throw new PrefabPathConflict(entry.modifier, pathId);
            paths.add(pathId);
          }
          for (const { type, updates } of resolvedOverrides(layers)) {
            Scene.applyFields(object, type, updates);
          }

          let modifierNodeEntry: ModifierEntry | undefined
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

          for (const { entry, index, pathId } of layers) {
            const mods = entry.modifier.modifications.get(pathId);
            for (const addedNodeId of mods?.addedNodes ?? []) {
              const added = this.getNode(addedNodeId, entry.modifier.sceneId);
              if (added) {
                stack.push({
                  ancestor: ancestry,
                  nodeId: added.id,
                  sceneId: added.sceneId,
                  parent: node,
                  modifiers: modifiers.slice(0, index),
                  parentModifierNode: entry.node,
                });
              }
            }
          }
        }
      }
    }

    if (root && parent) {
      parent.addNode(root);
      this.indexSubtree(root, true);
    }

    return root;
  }

  private rebuildSceneObject(
    objectId: number, componentType: ComponentType, preserveOverrideDrafts = false, only?: SceneNode,
  ) {
    // Rebuild scene object using new descriptor and modifications
    const object = this.objects.get(objectId)

    if (object === undefined) {
      throw new Error('object not found')
    }

    for (const node of only ? [only] : this.placements.get(objectId) ?? []) {
      const editableModifier = node.getTopLevelModifierNode()?.modifierNode;
      if (preserveOverrideDrafts && editableModifier) {
        const key = Scene.overrideSaveKey(Scene.overrideAddress(node, editableModifier), componentType);
        if (this.pendingObjectWrites.has(key) || this.saves.unsaved.has(key)) {
          continue;
        }
      }

      if (componentType === ComponentType.Self) {
        node.sceneObject.updateComponent(componentType, object.descriptor.name, false)
      } else {
        const descriptor = object.components.get(componentType)

        if (descriptor === undefined) {
          runInAction(() => {
            node.sceneObject.removeComponent(componentType);
            node.syncRenderComponent(componentType);
          });
          continue;
        }

        // Publish a new component together with its runtime owner.
        if (node.sceneObject.components[componentType] === undefined) {
          runInAction(() => {
            node.sceneObject.updateComponent(componentType, descriptor, false, true);
            node.syncRenderComponent(componentType);
          });
        } else node.sceneObject.updateComponent(componentType, descriptor, false, true);
      }

      for (const { updates } of resolvedOverrides(placementLayers(node), componentType)) {
        Scene.applyFields(node.sceneObject, componentType, updates);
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

  private savedOverride(modifier: ModifierNode, pathId: number, type: ComponentType): OverrideValue {
    const value = modifier.modifications.get(pathId)?.sceneObject[type];
    return JSON.parse(JSON.stringify(value ?? null));
  }

  private async persistOverrideEdit(edit: OverrideEdit, modifier: ModifierNode, reverting: boolean) {
    const { address, target, componentType, before, after } = edit;
    const { modifications } = await this.updateOverride(address, {
      change: {
        key: componentType, target,
        previous: reverting ? after : before, value: reverting ? before : after,
      },
    });
    runInAction(() => { modifier.getModificationEntry(address.pathId).sceneObject = modifications; });
    return modifications;
  }

  private async saveTransformOverride(
    node: SceneNode, modifier: ModifierNode, channel: TransformChannel, axis: 0 | 1 | 2 | undefined, values: number[],
  ) {
    const address = Scene.overrideAddress(node, modifier);
    const before = this.savedOverride(modifier, address.pathId, ComponentType.Transform) as TransformPropsDescriptor | null;
    const base = this.objects.get(node.sceneObject.id)?.components.get(ComponentType.Transform) as TransformPropsDescriptor | undefined;
    if (!base) {
      throw new Error('The scene object no longer has a transform.');
    }
    const fields = resolveFields(ComponentType.Transform, base, placementLayers(node));
    const prior = fields.get(channel)?.value as number[] | undefined;
    const field = transformProperties.fields[channel];
    const axes = field.codec.decode(prior ?? field.defaultValue);
    const indices = axis === undefined ? [0, 1, 2] : [axis];
    if (indices.every((index, i) => axes[index] === values[i])) {
      return false;
    }
    indices.forEach((index, i) => { axes[index] = values[i]; });
    const edit: OverrideEdit = {
      kind: 'override', address, target: { nodeId: node.id, sceneId: node.sceneId },
      objectId: node.sceneObject.id, componentType: ComponentType.Transform, before, after: { ...before, [channel]: axes },
    };
    await this.persistOverrideEdit(edit, modifier, false);
    this.recordSceneEdit(edit, 'Change ' + transformLabels[channel] + ' Override');
    return true;
  }

  private findOverrideNode(edit: OverrideEditLocation) {
    const { address, target, objectId, componentType } = edit;
    if (this.saves.unsaved.has(Scene.overrideSaveKey(address, componentType))) {
      throw new Error('Resolve the unsaved override first.');
    }
    for (const node of this.placements.get(objectId) ?? []) {
      if (node.id !== target.nodeId || node.sceneId !== target.sceneId) continue;
      const owner = placementLayers(node).at(-1);
      const modifier = owner?.entry.modifier;
      if (modifier?.id === address.modifierNodeId && modifier.sceneId === address.sceneId
        && owner?.pathId === address.pathId) return { node, modifier };
    }
    throw new Error('The prefab override no longer matches the open scene hierarchy.');
  }

  saveOverride(node: SceneNode, componentType: ComponentType, value: unknown, mergeProperties = false): Promise<void> {
    const modifier = node.getTopLevelModifierNode()?.modifierNode;
    if (!modifier) {
      return Promise.resolve();
    }

    const address = Scene.overrideAddress(node, modifier);
    // Capture the live value now and read the previous saved value when this write runs.
    const requested: OverrideValue = JSON.parse(JSON.stringify(value ?? null));
    const key = Scene.overrideSaveKey(address, componentType);
    const failure = `Could not save override on "${node.sceneObject.name.get()}".`;
    this.beginObjectWrite(key);

    const savedValue = () => this.savedOverride(modifier, address.pathId, componentType);
    const persist = async (value: unknown) => {
      const before = savedValue();
      const after = value as OverrideValue;
      if (comparer.structural(before, after)) {
        return;
      }
      const edit: OverrideEdit = {
        kind: 'override', address, target: { nodeId: node.id, sceneId: node.sceneId },
        objectId: node.sceneObject.id, componentType, before, after,
      };
      const modifications = await this.persistOverrideEdit(edit, modifier, false);
      edit.after = modifications[componentType] ?? null;
      const previousName = typeof before === 'string' ? before : this.objects.get(edit.objectId)?.descriptor.name;
      const label = componentType === ComponentType.Self
        ? 'Rename ' + (previousName ?? 'Prefab Instance')
        : 'Change ' + overrideLabel(componentType);
      this.recordSceneEdit(edit, label);
    };
    let save: Promise<void>;
    if (componentType === ComponentType.Self || mergeProperties) {
      this.finishPropertyEdits();
      save = this.saves.enqueue(key, failure, () => {
        const before = savedValue();
        return persist(mergeProperties && requested && typeof requested === 'object'
          ? { ...(typeof before === 'object' ? before : {}), ...requested }
          : requested);
      });
    } else {
      save = this.queueDescriptor(
        key, node.sceneObject.id, componentType, requested, failure, savedValue, persist, node,
      );
    }
    return save.finally(() => this.endObjectWrite(key));
  }

  private async revertOverride(
    node: SceneNode,
    modifier: ModifierNode,
    componentType: ComponentType,
    propertyPath?: string,
  ) {
    if (this.sceneHistoryPending) {
      return;
    }
    const address = Scene.overrideAddress(node, modifier);
    const key = Scene.overrideSaveKey(address, componentType);
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue(key, 'Could not revert the override.', async () => {
        const propagate = this.preparePropagation(node.sceneObject.id, componentType, node);
        const before = this.savedOverride(modifier, address.pathId, componentType);
        const target = { nodeId: node.id, sceneId: node.sceneId };
        const { modifications } = await this.updateOverride(address, {
          remove: { key: componentType, propertyPath, expected: { target, previous: before } },
        });
        runInAction(() => { modifier.getModificationEntry(address.pathId).sceneObject = modifications; });
        this.recordSceneEdit({
          kind: 'override', address, target, objectId: node.sceneObject.id,
          componentType, before, after: modifications[componentType] ?? null,
        }, 'Revert ' + overrideLabel(componentType, propertyPath));
        propagate();
      }, false);
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private requireSavedPrefab(objectId: number, componentType: ComponentType) {
    if (!this.objects.has(objectId)) {
      throw new Error('Could not find the base scene object.');
    }
    if (this.saves.unsaved.has(`base:${objectId}:${componentType}`)) {
      throw new Error('Resolve the unsaved prefab changes first.');
    }
  }

  private updateAppliedOverrideCache(
    { address, objectId, componentType }: OverrideEditLocation,
    modifier: ModifierNode,
    { base, modifications, projectNames }: OverrideResult,
  ) {
    const object = this.objects.get(objectId);
    runInAction(() => {
      if (object) {
        if (componentType === ComponentType.Self && typeof base === 'string') {
          object.descriptor = { ...object.descriptor, name: base };
        } else if (base && typeof base === 'object') {
          object.components.set(componentType, base);
        }
      }
      if (projectNames?.items.length) {
        // The folder API displays the prefab scene name, which can differ from the stored folder item name.
        const ids = new Set(projectNames.items.map(({ id }) => id));
        for (const item of store.project?.getAllItemsOfType('tree-node') ?? []) {
          if (ids.has(item.id)) {
            item.name = projectNames.sceneName;
          }
        }
      }
      modifier.getModificationEntry(address.pathId).sceneObject = modifications;
    });
  }

  private async applyOverride(
    node: SceneNode,
    modifier: ModifierNode,
    componentType: ComponentType,
    propertyPath?: string,
  ) {
    if (this.sceneHistoryPending) {
      return;
    }
    const address = Scene.overrideAddress(node, modifier);
    const key = Scene.overrideSaveKey(address, componentType);
    const location: OverrideEditLocation = {
      address, componentType, objectId: node.sceneObject.id, target: { nodeId: node.id, sceneId: node.sceneId },
    };
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('apply-override', 'Could not apply the override.', async () => {
        this.requireSavedPrefab(location.objectId, componentType);
        if (this.saves.unsaved.has(key)) {
          throw new Error('Resolve the unsaved override first.');
        }
        const expected = { previous: this.savedOverride(modifier, address.pathId, componentType) };
        const result = await this.updateOverride(address, {
          apply: { key: componentType, propertyPath, ...location.target, expected },
        });
        const propagate = this.preparePropagation(location.objectId, componentType);
        this.updateAppliedOverrideCache(location, modifier, result);
        if (result.applyToken) {
          this.recordSceneEdit({ ...location, kind: 'apply-override', token: result.applyToken }, 'Apply ' + overrideLabel(componentType, propertyPath));
        } else {
          runInAction(() => { this.sceneRedo = []; });
        }
        propagate();
      }, false);
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private updateOverrideTransferCache(
    source: OverrideAddress, sourceModifier: ModifierNode, destination: OverrideAddress, modifier: ModifierNode,
    { modifications, sourceModifications }: OverrideResult,
  ) {
    runInAction(() => {
      modifier.getModificationEntry(destination.pathId).sceneObject = modifications;
      if (sourceModifications) {
        sourceModifier.getModificationEntry(source.pathId).sceneObject = sourceModifications;
      }
    });
  }

  private async replayOverrideTransfer(edit: TransferOverrideEdit, direction: 'undo' | 'redo') {
    const { address, destination, componentType, token } = edit;
    const { node, modifier: sourceModifier } = this.findOverrideNode(edit);
    const entry = placementLayers(node).find(({ entry: { modifier }, pathId }) =>
      modifier.id === destination.modifierNodeId && modifier.sceneId === destination.sceneId
      && pathId === destination.pathId)?.entry;
    if (!entry) {
      throw new Error('The destination override no longer matches the open scene hierarchy.');
    }
    if (this.saves.unsaved.has(Scene.overrideSaveKey(destination, componentType))) {
      throw new Error('Resolve the unsaved destination override first.');
    }
    const result = await this.updateOverride(destination, { replayTransfer: { token, direction } });
    this.updateOverrideTransferCache(address, sourceModifier, destination, entry.modifier, result);
  }

  private async applyAsOverride(
    root: SceneNode,
    node: SceneNode,
    modifier: ModifierNode,
    componentType: ComponentType,
    propertyPath?: string,
  ) {
    const sourceModifier = root.modifierNode;
    if (this.sceneHistoryPending || !sourceModifier) {
      return;
    }

    const source = Scene.overrideAddress(node, sourceModifier);
    const destination = Scene.overrideAddress(node, modifier);
    const target = { nodeId: node.id, sceneId: node.sceneId };
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('transfer-override', 'Could not transfer the override.', async () => {
        if ([source, destination].some((address) => this.saves.unsaved.has(Scene.overrideSaveKey(address, componentType)))) {
          throw new Error('Resolve the unsaved overrides first.');
        }
        const result = await this.updateOverride(destination, {
          source: {
            ...source, key: componentType, propertyPath, expected: {
              target,
              source: this.savedOverride(sourceModifier, source.pathId, componentType),
              destination: this.savedOverride(modifier, destination.pathId, componentType),
            },
          },
        });
        const propagate = this.preparePropagation(node.sceneObject.id, componentType);
        this.updateOverrideTransferCache(source, sourceModifier, destination, modifier, result);
        if (result.transferToken) {
          this.recordSceneEdit({
            kind: 'transfer-override', address: source, destination, target,
            objectId: node.sceneObject.id, componentType, token: result.transferToken,
          }, 'Transfer ' + overrideLabel(componentType, propertyPath));
        } else {
          runInAction(() => { this.sceneRedo = []; });
        }
        propagate();
      }, false);
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  getApplyTargets(node: SceneNode, componentType: ComponentType, propertyPath?: string) {
    const chain = modifierChain(node);
    const root = chain[0]?.node;
    const source = root?.modifierNode;
    const base = this.objects.get(node.sceneObject.id);
    if (!root || !source || !base) {
      return [];
    }

    const targets: { label: string, action: () => void }[] = [{
      label: `Apply to ${base.descriptor.name}`,
      action: () => { void this.applyOverride(node, source, componentType, propertyPath); },
    }];
    for (const { modifier, node: instance } of chain) {
      if (modifier !== source && instance) {
        const parent = instance.parentModifierNode?.parent ?? instance.parent;
        const name = parent?.sceneRoot.sceneObject.name.get() ?? instance.sceneObject.name.get();
        targets.push({
          label: `Apply as override in ${name}`,
          action: () => { void this.applyAsOverride(root, node, modifier, componentType, propertyPath); },
        });
      }
    }
    targets.push({
      label: 'Revert Override',
      action: () => { void this.revertOverride(node, source, componentType, propertyPath); },
    });
    return targets;
  }

  private async navigateTree(nodeId: number, sceneId: number, stack: SceneNode[]) {
    this.finishPropertyEdits();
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
        if (tree) this.indexSubtree(tree, false);
        return false;
      }

      runInAction(() => {
        this.saves.unsaved.clear();
        this.saves.errors.clear();
        if (this.root) this.indexSubtree(this.root, false);
        this.rootStack = [...stack, tree];
        this.root = tree;
        this.placements.clear();
        this.indexSubtree(tree, true);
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

    if (this.sceneHistoryPending) {
      throw new Error('Wait for the current scene edit to finish.');
    }
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    let failure: unknown;
    try {
      await this.saves.enqueue('prefab-conversion', 'Could not create the prefab.', async () => {
        let body: ConversionResponse;
        try {
          const response = await Http.post<unknown, ConversionResponse>(`/api/tree-nodes/tree/${sceneId}`, payload);
          if (!response.ok) {
            throw new Error(await response.errorMessage('Could not create the prefab.'));
          }
          body = await response.body();
        } catch (error) {
          failure = error instanceof Error ? error : new Error('Could not create the prefab.');
          return;
        }
        if (body.conversionToken) {
          this.recordSceneEdit({
            kind: 'convert-prefab', sceneId, parent: parentDescriptor, nodeId: node.id,
            modifierId: body.root.id, folder, token: body.conversionToken,
          }, 'Convert ' + node.sceneObject.name.get() + ' to Prefab');
        } else {
          runInAction(() => { this.sceneRedo = []; });
        }
        await this.replaceConvertedNode(node, parent, folder, body);
      }, false);
      if (failure) {
        throw failure;
      }
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async replaceConvertedNode(node: SceneNode, parent: SceneNode, folder: FolderInterface, body: ConversionResponse) {
    const { item, removedItemId } = body;
    runInAction(() => {
      if (item) {
        const projectItem = new ProjectItem<SceneNode>(item.id, item.name, item.type, folder, item.itemId);
        projectItem.item = node;
        folder.addItem(projectItem);
      }
      if (removedItemId !== undefined) {
        folder.items = folder.items.filter((entry) => entry.id !== removedItemId);
        const project = store.project;
        if (project?.selectedItem?.id === removedItemId) {
          project.selectedItem = null;
        }
      }
      this.updateCachedParent(node.actualSceneId, node.actualNodeId, parent.getParentDescriptor().descriptor.parentNodeId, null);
    });
    const replacement = await this.attachSavedSubtree(body, parent);
    if (replacement) {
      const selected = this.selectedNode === node || this.selectedNode?.isAncestor(node);
      this.indexSubtree(node, false);
      node.detachSelf();
      if (selected) {
        this.setSelected(replacement);
      }
    }
  }

  private async replayConversion(edit: ConversionEdit, direction: 'undo' | 'redo') {
    const { sceneId, parent: address, folder, token } = edit;
    const parent = this.findHistoryParent(sceneId, address);
    const expected = direction === 'undo' ? edit.modifierId : edit.nodeId;
    const node = parent?.children.find((entry) => entry.actualSceneId === sceneId && entry.actualNodeId === expected);
    if (!node || !parent) {
      throw new Error('The prefab conversion no longer matches the open scene hierarchy.');
    }
    const response = await Http.post<unknown, ConversionResponse>(`/api/tree-nodes/tree/${sceneId}/history`, { token, direction });
    if (!response.ok) {
      throw new Error(await response.errorMessage('Could not replay the prefab conversion.'));
    }
    const body = await response.body();
    edit.token = body.conversionToken ?? token;
    await this.replaceConvertedNode(node, parent, folder, body);
  }

  async instantiatePrefab(subSceneId: number, parent: SceneNode) {
    if (this.sceneHistoryPending) {
      throw new Error('Wait for the current scene edit to finish.');
    }
    const { descriptor: parentDescriptor, modifierNode } = parent.getParentDescriptor()

    const payload = {
      ...parentDescriptor,
      subSceneId,
    }

    const sceneId = modifierNode?.modifierNode?.sceneId ?? parent.sceneId

    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    let failure: Error | undefined;
    try {
      await this.saves.enqueue('prefab-placement', 'Could not place the prefab.', async () => {
        let body: SubtreeResponse;
        try {
          const response = await Http.post<unknown, SubtreeResponse>(`/api/tree-nodes/${sceneId}`, payload);
          if (!response.ok) {
            throw new Error(await response.errorMessage('Could not place the prefab.'));
          }
          body = await response.body();
        } catch (error) {
          // Placement failures appear in the scene drop dialog.
          failure = error instanceof Error ? error : new Error('Could not place the prefab.');
          return;
        }
        const placed = await this.attachSavedSubtree(body, parent);
        if (body.historyToken) {
          this.recordSceneEdit({
            kind: 'place-prefab', sceneId, nodeId: body.root.id, parent: parentDescriptor, token: body.historyToken,
          }, 'Place ' + (placed?.sceneObject.name.get() ?? 'Prefab'));
        } else {
          runInAction(() => { this.sceneRedo = []; });
        }
      }, false);
      if (failure) {
        throw failure;
      }
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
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
    this.indexSubtree(node, false);
    node.detachSelf();
  }

  async deleteNode(node: SceneNode): Promise<void> {
    if (!node.canDelete) {
      throw new Error('Only nodes owned by the current scene can be deleted.');
    }
    if (this.sceneHistoryPending) {
      throw new Error('Wait for the current scene edit to finish.');
    }

    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    let failure: Error | undefined;
    try {
      await this.saves.enqueue('scene-delete', 'Could not delete the scene node.', async () => {
        const parent = node.parent?.getParentDescriptor().descriptor;
        const { actualSceneId: sceneId, actualNodeId: nodeId } = node;
        let result: DeleteResponse;
        try {
          const response = await Http.delete<DeleteResponse>(`/api/tree-nodes/${sceneId}/${nodeId}`);
          if (!response.ok) {
            throw new Error(await response.errorMessage('Could not delete the scene node.'));
          }
          result = await response.body();
        } catch (error) {
          // Initial deletion errors appear in the existing deletion dialog.
          failure = error instanceof Error ? error : new Error('Could not delete the scene node.');
          return;
        }
        if (result.historyToken && parent) {
          const kind = node.modifierNode ? 'delete-prefab' : 'delete';
          this.recordSceneEdit({ kind, sceneId, nodeId, parent, token: result.historyToken }, 'Delete ' + node.sceneObject.name.get());
        } else {
          runInAction(() => { this.sceneRedo = []; });
        }
        runInAction(() => { this.removeNode(node, result.deletedNodeIds); });
      }, false);
      if (failure) {
        throw failure;
      }
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async attachSavedSubtree(body: NodesResponse2, parent: SceneNode) {
    try {
      this.processNodeResponse(body, parent);
      const node = await this.createTree(body.root.id, body.root.sceneId, parent);
      if (node) {
        return node;
      }
    } catch (error) {
      // The server has already committed the edit, even if the editor cannot rebuild it.
      if (error instanceof PrefabPathConflict) {
        runInAction(() => { this.treeError = 'The node was saved. ' + error.message; });
        return;
      }
    }
    runInAction(() => {
      this.treeError = 'The node was saved, but the hierarchy could not be refreshed. Reopen the scene.';
    });
  }

  private async replaySubtree(edit: SubtreeEdit, reverting: boolean) {
    const { sceneId, nodeId, parent, token } = edit;
    const creation = edit.kind === 'create' || edit.kind === 'place-prefab';
    const deleting = creation === reverting;
    const url = `/api/tree-nodes/${sceneId}/${nodeId}/history`;
    const destination = this.findHistoryParent(sceneId, parent);
    const target = deleting
      ? destination?.children.find((child) => child.actualSceneId === sceneId && child.actualNodeId === nodeId)
      : destination;
    if (!target) {
      throw new Error('This history step no longer matches the open scene hierarchy.');
    }
    if (deleting) {
      const response = await Http.post<{ token: string }, ReplayResponse<DeleteResponse>>(`${url}/delete`, { token });
      if (!response.ok) {
        throw new Error(await response.errorMessage('Could not delete the subtree.'));
      }
      const result = await response.body();
      edit.token = result.historyToken;
      runInAction(() => { this.removeNode(target, result.deletedNodeIds); });
    } else {
      const response = await Http.post<{ token: string }, ReplayResponse<SubtreeResponse>>(`${url}/restore`, { token });
      if (!response.ok) {
        throw new Error(await response.errorMessage('Could not restore the subtree.'));
      }
      const result = await response.body();
      edit.token = result.historyToken;
      await this.attachSavedSubtree(result, target);
    }
  }

  async addChild(
    component: { type: ComponentType, props: PropsBase } | undefined,
    name: string,
    parent: SceneNode,
  ) {
    if (this.sceneHistoryPending) {
      return;
    }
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

    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      let subtree: SceneNode | undefined;
      await this.saves.enqueue('scene-create', 'Could not create the scene node.', async () => {
        const response = await Http.post<unknown, SubtreeResponse>(`/api/scene-objects/${sceneId}`, payload);
        if (!response.ok) {
          throw new Error(await response.errorMessage('The scene creation was rejected.'));
        }
        const body = await response.body();
        if (body.historyToken) {
          this.recordSceneEdit({
            kind: 'create', sceneId, nodeId: body.root.id, parent: parentDescriptor, token: body.historyToken,
          }, 'Create ' + name);
        } else {
          runInAction(() => { this.sceneRedo = []; });
        }
        subtree = await this.attachSavedSubtree(body, parent);
      }, false);
      return subtree;
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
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
