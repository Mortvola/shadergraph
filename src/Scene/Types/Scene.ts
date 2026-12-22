import LightingPreview from '../LightingPreview';
import {
  readLightingPresets, validateLightingPresets, type LightingPreset, type LightingPresetState,
} from '../LightingPresets';
import { applyIssues, presetTargets } from '../PresetTargets';
import SceneIndirectRuntime from '../SceneIndirectRuntime';
import SceneProbeRuntime from '../SceneProbeRuntime';
import SceneEnvironmentRuntime from '../../Environment/SceneEnvironmentRuntime';
import type EnvironmentProjectItem from '../../Project/Types/EnvironmentProjectItem';
import { descendants, SceneReferenceIndex, type ReferenceBinding, type SceneObjectReference } from '../SceneObjectReference';
import { ReferenceRemapper } from '../ReferenceRemapper';
import { quatd } from 'wgpu-matrix';
import { comparer, observable, runInAction } from 'mobx';
import { replacementGeometry, type MeshShape } from '../../Properties/Mesh';
import type ReflectionProbeProps from '../../Renderer/Properties/ReflectionProbeProps';
import type MeshProps from '../../Renderer/Properties/MeshProps';
import {
  readSceneEnvironment, sceneEnvironmentProperties, sceneEnvironmentState, sceneEnvironmentUpdate,
  type EnvironmentNumericField, type SceneEnvironment, type SceneEnvironmentState, type SceneEnvironmentUpdate,
} from '../../Properties/SceneEnvironment';
import { transformProperties } from '../../Properties/Components';
import {
  patchProperty, propertyDefinition, propertyValue, removeProperty, snapshot,
} from '../../Properties/Editing';
import { store } from '../../State/store';
import Http from '../../Http/src';
import SaveQueue from '../../State/SaveQueue';
import { isTreeNodeDescriptor, type SceneDescriptor } from './Types';
import type {
  CameraState, ProbeState, InitialTransform, ItemResponse,
  ModificationEntry,
  NodeId,
  ComponentPropertyInput, ComponentPropertyOptions, ComponentPropertyTarget, ComponentPropertyValue, PropertyEdit,
  NodesResponse2, SceneId, SceneInterface, SceneItemType, SceneObjectDescriptor,
  SceneObjectInterface, SceneObjectModifications, TransformChannel, TransformPatch, TransformPropsDescriptor,
  TreeNodeDescriptor,
} from './Types';
import SceneNode, { type ParentDescriptor } from './SceneNode';
import SceneObject, { type ComponentMap } from './SceneObject';
import ModifierNode from './ModifierNode';
import { isModifierNode } from './ModifierNode';
import ProjectItem from '../../Project/Types/ProjectItem';
import { type FolderInterface, ProjectItemType } from '../../Project/Types/types';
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

type PropertyWrite = Pick<ComponentPropertyDraft,
  'objectId' | 'componentType' | 'path' | 'value' | 'defaultValue' | 'placement'>;

type ComponentPropertyDraft = {
  field: object;
  key: string;
  objectId: number;
  componentType: ComponentType;
  path: readonly string[];
  value: SavedProperty;
  defaultValue: ComponentPropertyValue;
  placement?: OverrideEditLocation & { modifier: ModifierNode };
  transformNode?: SceneNode;
  read: () => FieldState;
  confirmed: { state: FieldState };
  next: FieldState;
  write: (state: FieldState) => void;
};

type ComponentPresenceEdit = {
  kind: 'component-presence';
  selectProbe?: boolean;
  added: boolean;
  objectId: number;
  componentType: ComponentType;
  props: ComponentPropsDescriptor;
  restoreToken?: string;
};

type ReparentEdit = {
  kind: 'reparent';
  referenceHistory?: string;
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
type SelectionEdit = { kind: 'default-camera', token: string } | { kind: 'active-probe', token: string };
type EnvironmentEdit = { kind: 'environment', before: SceneEnvironment, after: SceneEnvironment };
type EnvironmentChange =
  | { field: 'assetId', value: number | null }
  | { field: 'backgroundMode', value: SceneEnvironment['backgroundMode'] }
  | { field: EnvironmentNumericField, value: number };
type SceneEdit = { kind: 'apply-lighting', preset: LightingPreset, token: string }
  | { kind: 'lighting-presets', token: string } | SelectionEdit | EnvironmentEdit
  | TransformEdit | ComponentPropertyEdit | ComponentPresenceEdit
  | OverrideEdit | ApplyOverrideEdit | TransferOverrideEdit | ReparentEdit | RenameEdit | ConversionEdit | SubtreeEdit;

function environmentLabel({ field }: EnvironmentChange) {
  return field === 'assetId' ? 'Change Environment' : 'Change Environment ' + propertyLabel(field);
}

type RecordedSceneEdit = SceneEdit & { label: string };

const transformLabels = { translate: 'Position', rotate: 'Rotation', scale: 'Scale' };

function sameTransformVector(channel: TransformChannel, before: number[], after: number[]) {
  // Do not round a small nonzero scale to zero. That changes parent invertibility.
  if (channel === 'scale') return before.every((v, i) => v === after[i]);
  if (channel === 'translate') return before.every((v, i) => Math.abs(v - after[i]) <= 1e-6);
  const a = quatd.fromEuler(before[0], before[1], before[2], 'xyz');
  const b = quatd.fromEuler(after[0], after[1], after[2], 'xyz');
  return Math.abs(quatd.dot(a, b)) >= 1 - 1e-13;
}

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

function hasProbe(node: SceneNode) {
  return !!node.sceneObject.components[ComponentType.ReflectionProbe];
}

function hasCamera(node: SceneNode) {
  return !!node.sceneObject.components[ComponentType.Camera];
}

class Scene implements SceneInterface {
  id: number;

  @observable
  accessor name = '';

  @observable
  accessor rootStack: SceneInterface['rootStack'] = []

  @observable
  accessor root: SceneNode | undefined

  private renderedScene: SceneNode | undefined

  @observable.ref
  accessor environmentRuntime: SceneEnvironmentRuntime | undefined;

  @observable
  accessor selectedNode: SceneNode | null = null;

  draggingNode: SceneNode | null = null;

  private nodes: Map<SceneId, Map<NodeId, TreeNodeDescriptor | ModifierNode>> = new Map()

  private objects: Map<number, {
    descriptor: SceneObjectDescriptor,
    components: ComponentMap,
  }> = new Map()

  @observable
  private accessor hierarchyError: string | null = null;

  // A recovered placement must not clear another placement's error or a
  // hierarchy failure. Keep only bindings that currently have a failure.
  readonly meshErrors = observable.map<SceneNode, string>(undefined, { deep: false });

  get treeError(): string | null {
    return this.hierarchyError ?? this.meshErrors.values().next().value ?? null;
  }

  set treeError(value: string | null) {
    this.hierarchyError = value;
  }

  readonly references = new ReferenceRemapper();

  @observable.ref
  private accessor environmentState = readSceneEnvironment({});

  get environment() { return this.environmentState.environment; }
  get environmentRevision() { return this.environmentState.environmentRevision; }

  @observable.ref
  private accessor environmentDraft: EnvironmentChange | undefined;

  @observable.shallow
  private accessor environmentWrites: EnvironmentChange[] = [];

  // Inspector feedback stays separate from the last acknowledged snapshot.
  get environmentPreview() {
    const values = { ...this.environment };
    for (const { field, value } of this.environmentWrites) Object.assign(values, { [field]: value });
    const draft = this.environmentDraft;
    if (draft) Object.assign(values, { [draft.field]: draft.value });
    return values;
  }

  private get canEditEnvironment() {
    return store.scene === this && !!this.root && this.rootStack.length === 1 && !this.sceneHistoryPending;
  }

  setEnvironmentAsset(value: number | null) {
    if (!this.canEditEnvironment) return;
    sceneEnvironmentProperties.fields.assetId.codec.decode(value);
    this.finishPropertyEdits();
    if (this.environmentPreview.assetId !== value) this.queueEnvironment({ field: 'assetId', value });
  }

  setEnvironmentBackgroundMode(value: SceneEnvironment['backgroundMode']) {
    if (!this.canEditEnvironment) return;
    sceneEnvironmentProperties.fields.backgroundMode.codec.decode(value);
    this.finishPropertyEdits();
    if (this.environmentPreview.backgroundMode !== value) this.queueEnvironment({ field: 'backgroundMode', value });
  }

  previewEnvironment(field: EnvironmentNumericField, value: number) {
    if (!this.canEditEnvironment) return;
    if (!sceneEnvironmentProperties.fields[field].codec.accepts(value)) {
      this.finishEnvironmentEdit(field, true);
      return;
    }
    if (this.environmentDraft?.field !== field) this.finishPropertyEdits();
    runInAction(() => {
      this.environmentDraft = undefined;
      if (this.environmentPreview[field] !== value) this.environmentDraft = { field, value };
    });
  }

  finishEnvironmentEdit(field: EnvironmentNumericField, cancel = false) {
    if (this.environmentDraft?.field !== field) return;
    if (cancel) runInAction(() => { this.environmentDraft = undefined; });
    else this.flushEnvironmentDraft();
  }

  private flushEnvironmentDraft() {
    const draft = this.environmentDraft;
    if (!draft) return;
    runInAction(() => {
      this.environmentDraft = undefined;
      this.queueEnvironment(draft);
    });
  }

  private queueEnvironment(change: EnvironmentChange) {
    runInAction(() => { this.environmentWrites.push(change); });
    void this.saves.enqueue('environment:' + change.field, 'Could not save the scene environment.', async () => {
      try {
        // Rebase just this field on earlier successful writes, never on failed previews.
        const before = this.environment;
        if (before[change.field] === change.value) return;
        await this.persistEnvironment({ ...before, [change.field]: change.value });
        this.recordSceneEdit({ kind: 'environment', before, after: this.environment }, environmentLabel(change));
      } finally {
        runInAction(() => { this.environmentWrites.shift(); });
      }
    });
  }

  private async persistEnvironment(environment: SceneEnvironment) {
    if (this.rootStack.length !== 1) throw new Error('Return to the scene to edit its environment.');
    const update = sceneEnvironmentUpdate.encode({ environment, expectedRevision: this.environmentRevision });
    const response = await Http.patch<SceneEnvironmentUpdate, SceneEnvironmentState>(
      `/api/scenes/${this.id}/environment`, update,
    );
    if (!response.ok) throw new Error(await response.errorMessage('The environment change was rejected.'));
    const state = sceneEnvironmentState.decode(await response.body());
    runInAction(() => { this.environmentState = state; });
  }

  @observable.ref
  private accessor cameraState: CameraState = { defaultCamera: null, defaultCameraRevision: 0 };

  @observable.ref
  private accessor cameraBinding: ReferenceBinding = { status: 'unassigned' };

  get defaultCamera() { return this.cameraState.defaultCamera; }
  get defaultCameraRevision() { return this.cameraState.defaultCameraRevision; }
  get defaultCameraNode() { return this.cameraBinding.node; }
  get defaultCameraStatus() { return this.cameraBinding.status; }
  get defaultCameraRuntime() { return this.defaultCameraNode?.cameraRuntime; }

  private bindDefaultCamera(state: CameraState) {
    const root = this.root;
    const binding: ReferenceBinding = root && this.rootStack.length === 1 && state.defaultCamera !== null
      ? new SceneReferenceIndex(descendants(root, false)).bind(state.defaultCamera, hasCamera)
      : { status: 'unassigned' };
    runInAction(() => {
      this.cameraState = { defaultCamera: state.defaultCamera, defaultCameraRevision: state.defaultCameraRevision };
      this.cameraBinding = binding;
    });
  }

  @observable.ref
  private accessor probeState: ProbeState = { activeProbe: null, activeProbeRevision: 0 };

  @observable.ref
  private accessor probeBinding: ReferenceBinding = { status: 'unassigned' };

  @observable.ref
  accessor probeRuntime: SceneProbeRuntime | undefined;

  @observable.ref
  accessor indirectRuntime: SceneIndirectRuntime | undefined;

  get probeEditPending() {
    return this.transformSavePending || this.propertySavePending || !!this.changedPreview
      || !!this.environmentDraft || !!this.environmentWrites.length || !!this.pendingObjectWrites.size;
  }

  @observable.ref
  private accessor presetState = readLightingPresets({});

  readonly lightingPreview: LightingPreview = new LightingPreview(this);

  get lightingPresets() { return this.presetState.lightingPresets; }
  get lightingPresetsRevision() { return this.presetState.lightingPresetsRevision; }

  async setLightingPresets(presets: readonly LightingPreset[]) {
    if (!this.root || this.rootStack.length !== 1 || this.sceneHistoryPending) return;
    validateLightingPresets(presets);
    if (comparer.structural(this.lightingPresets, presets)) return;
    this.lightingPreview.exit();
    const lightingPresets = snapshot(presets);
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('lighting-presets', 'Could not save lighting presets.', async () => {
        if (!this.root || this.saves.errors.has('selection-refresh')) throw new Error('Reload the scene first.');
        const previous = new Map(this.lightingPresets.map(p => [p.id, p]));
        const changed = lightingPresets.flatMap(preset => {
          const prior = new Map(previous.get(preset.id)?.lights.map(light => [light.id, light]));
          return preset.lights.filter(light => !comparer.structural(prior.get(light.id), light));
        });
        if (changed.length && presetTargets(this.root, changed).some(match => match.status !== 'resolved')) {
          throw new Error('Select a compatible light in this scene.');
        }
        const token = await this.persistLightingPresets({ lightingPresets });
        if (token) this.recordSceneEdit({ kind: 'lighting-presets', token }, 'Edit Lighting Presets');
      });
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async persistLightingPresets(change: { lightingPresets: readonly LightingPreset[] } | { token: string }) {
    if (this.rootStack.length !== 1) throw new Error('Return to the scene to edit lighting presets.');
    const response = await Http.patch<unknown, LightingPresetState & { historyToken?: string }>(
      `/api/scenes/${this.id}/lighting-presets`, { ...change, expectedRevision: this.lightingPresetsRevision },
    );
    if (!response.ok) throw new Error(await response.errorMessage('Lighting presets were rejected.'));
    const state = await response.body();
    runInAction(() => { this.presetState = readLightingPresets(state); });
    return state.historyToken;
  }

  async applyLightingPreset(id: string) {
    const preset = this.lightingPresets.find(p => p.id === id);
    if (!preset || this.lightingPreview.blocked) return;
    this.lightingPreview.exit();
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('apply-lighting', 'Could not apply lighting.', async () => {
        const token = await this.persistAppliedLighting(preset);
        if (token) this.recordSceneEdit({ kind: 'apply-lighting', preset, token }, 'Apply Lighting Preset');
      });
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async persistAppliedLighting(preset: LightingPreset, token?: string) {
    if (!this.root || this.rootStack.length !== 1) throw new Error('Return to the scene to apply lighting.');
    const { issues, matches } = applyIssues(this.root, preset);
    if (issues.length) throw new Error(issues.join(' '));
    const type = ComponentType.Light;
    const slots = matches.map((match, i) => {
      if (match.status !== 'resolved') throw new Error('Missing light.');
      const node = match.node;
      const objectId = node.sceneObject.id;
      const components = this.objects.get(objectId)?.components;
      const base = components?.get(type);
      if (!components || !base) throw new Error('The light component is missing.');
      const layers = placementLayers(node);
      const owner = layers.at(-1);
      const expected = {
        objectId, target: preset.lights[i].target,
        layers: [base, ...layers.map(layer => this.savedOverride(layer.entry.modifier, layer.pathId, type))],
      };
      const propagate = this.preparePropagation(objectId, type, owner ? node : undefined);
      return { expected, propagate, components, owner };
    });
    const response = await Http.patch<unknown, {
      values: (Record<string, unknown> | null)[], historyToken?: string,
    }>(`/api/scenes/${this.id}/lighting-presets/apply`, {
      expected: slots.map(slot => slot.expected),
      ...(token ? { token } : { presetId: preset.id, expectedRevision: this.lightingPresetsRevision }),
    });
    if (!response.ok) throw new Error(await response.errorMessage('The lighting edit was rejected.'));
    const { values, historyToken } = await response.body();
    if (historyToken) runInAction(() => {
      for (const [i, { owner, components, expected, propagate }] of slots.entries()) {
        const value = values[i];
        if (comparer.structural(value, expected.layers.at(-1))) continue;
        if (owner) {
          const props = owner.entry.modifier.getModificationEntry(owner.pathId).sceneObject;
          if (value) props[type] = value;
          else delete props[type];
        } else if (value) components.set(type, value);
        propagate();
      }
    });
    return historyToken;
  }

  get activeProbe() { return this.probeState.activeProbe; }
  get activeProbeRevision() { return this.probeState.activeProbeRevision; }
  get activeProbeNode() { return this.probeBinding.node; }
  get activeProbeStatus() {
    const { status, node } = this.probeBinding;
    const props = node?.sceneObject.components[ComponentType.ReflectionProbe] as ReflectionProbeProps | undefined;
    return status === 'resolved' && !props?.enabled.get() ? 'inactive' : status;
  }

  private bindActiveProbe({ activeProbe, activeProbeRevision }: ProbeState) {
    const binding: ReferenceBinding = this.root && this.rootStack.length === 1 && activeProbe
      ? new SceneReferenceIndex(descendants(this.root, false)).bind(activeProbe, hasProbe)
      : { status: 'unassigned' };
    runInAction(() => {
      this.probeState = { activeProbe, activeProbeRevision };
      this.probeBinding = binding;
    });
  }

  setActiveProbe(node: SceneNode | null) {
    return this.setSelection('active-probe', node);
  }

  setDefaultCamera(node: SceneNode | null) {
    return this.setSelection('default-camera', node);
  }

  private async setSelection(kind: SelectionEdit['kind'], node: SceneNode | null) {
    if (!this.root || this.rootStack.length !== 1 || this.sceneHistoryPending) return;
    const probe = kind === 'active-probe';
    const address = node
      ? new SceneReferenceIndex(descendants(this.root, false)).repair(node, probe ? hasProbe : hasCamera) : null;
    if (address === undefined || comparer.structural(probe ? this.activeProbe : this.defaultCamera, address)) return;
    const label = probe ? 'Active Probe' : 'Default Camera';
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue(kind, 'Could not save the ' + label.toLowerCase() + '.', async () => {
        const token = await this.persistSelection(kind, { address });
        if (token) this.recordSceneEdit({ kind, token }, (node ? 'Set ' : 'Clear ') + label);
      });
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async persistSelection(kind: SelectionEdit['kind'],
    change: { address: SceneObjectReference | null } | { token: string }) {
    if (this.rootStack.length !== 1) throw new Error('Return to the scene to change its selection.');
    const expectedRevision = kind === 'active-probe' ? this.activeProbeRevision : this.defaultCameraRevision;
    const response = await Http.patch<unknown, (CameraState | ProbeState) & { historyToken?: string }>(
      `/api/scenes/${this.id}/${kind}`, { ...change, expectedRevision },
    );
    if (!response.ok) throw new Error(await response.errorMessage('The scene selection was rejected.'));
    const result = await response.body();
    if ('activeProbe' in result) this.bindActiveProbe(result);
    else this.bindDefaultCamera(result);
    return result.historyToken;
  }

  private get hasSelections() {
    return !!(this.defaultCameraRevision || this.defaultCamera || this.activeProbeRevision || this.activeProbe
      || this.lightingPresetsRevision || this.lightingPresets.length);
  }

  // A structural write has already committed. Keep history on refresh failure
  // and prevent consumers from using detached placements.
  private async refreshSelections() {
    if (this.rootStack.length !== 1 || !this.hasSelections) return;
    try {
      const response = await Http.get<CameraState & ProbeState & LightingPresetState>(`/api/scenes/${this.id}`);
      if (!response.ok) throw new Error();
      const state = await response.body();
      this.bindDefaultCamera(state);
      this.bindActiveProbe(state);
      runInAction(() => {
        this.presetState = readLightingPresets(state);
        this.saves.errors.delete('selection-refresh');
      });
    } catch {
      runInAction(() => {
        if (this.defaultCamera) this.cameraBinding = { status: 'missing' };
        if (this.activeProbe) this.probeBinding = { status: 'missing' };
        this.saves.errors.set('selection-refresh', 'Could not refresh scene selections. Reload the scene.');
      });
    }
  }

  private readonly placements = new Map<number, Set<SceneNode>>();

  // The frame listener reads this set directly. Repeated prefab placements
  // have distinct nodes, and disabling a parent preserves its camera icons.
  private readonly cameras = new Set<SceneNode>();
  get cameraPlacements(): ReadonlySet<SceneNode> { return this.cameras; }

  private indexSubtree(root: SceneNode, add: boolean) {
    const pending = [root];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (!add) {
        // A structural write can leave a gap before the updated default arrives.
        if (this.activeProbeNode === node) runInAction(() => { this.probeBinding = { status: 'missing' }; });
        if (this.defaultCameraNode === node) runInAction(() => { this.cameraBinding = { status: 'missing' }; });
        node.releaseBindings();
      }
      const id = node.sceneObject.id;
      const entries = this.placements.get(id);
      if (add) {
        if (node.cameraRuntime) this.cameras.add(node);
        if (entries) entries.add(node);
        else this.placements.set(id, new Set([node]));
      } else if (entries) {
        this.cameras.delete(node);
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
    transformNode?: SceneNode;
    cancel(): void;
    restore(): void;
    rebase(state: FieldState): void;
  };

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

  private historyAvailable(edit: RecordedSceneEdit | undefined) {
    return !!edit && (this.rootStack.length === 1 || (edit.kind !== 'default-camera' && edit.kind !== 'environment'
      && edit.kind !== 'lighting-presets' && edit.kind !== 'apply-lighting'));
  }

  get canUndoScene() {
    const edit = this.sceneUndo.at(-1);
    const available = this.historyAvailable(edit) || !!this.environmentDraft || this.environmentWrites.length > 0;
    return !this.sceneHistoryPending && (!!this.changedPreview || available || this.transformSavePending
      || this.propertySavePending || this.pendingObjectWrites.size > 0);
  }

  get canRedoScene() {
    const edit = this.sceneRedo.at(-1);
    return !this.sceneHistoryPending && !this.changedPreview && !this.transformSavePending && !this.propertySavePending
      && !this.environmentDraft && !this.environmentWrites.length
      && this.pendingObjectWrites.size === 0 && this.historyAvailable(edit);
  }

  get undoSceneLabel() {
    const environment = this.environmentDraft ?? this.environmentWrites.at(-1);
    if (environment) return 'Undo ' + environmentLabel(environment);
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

  cancelViewportDrag?: () => void;
  cancelCameraPilot?: (transform?: SceneNode) => void;

  private cancelViewportInput() {
    this.lightingPreview.exit();
    this.cancelCameraPilot?.();
    this.cancelViewportDrag?.();
  }

  supportsInitialTransform = false;
  private treeNavigation = 0;

  get pendingSaves(): Promise<void> {
    this.flushPropertyWrites();
    return this.saves.pending;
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

  // Restore the confirmed transform, then replay newer Enabled and axis edits
  // for this placement only. Other components keep their live previews.
  private restoreTransform(node: SceneNode) {
    if (!this.isOpenPlacement(node)) return;
    this.rebuildSceneObject(node.sceneObject.id, ComponentType.Transform, node);
    runInAction(() => {
      for (const draft of this.latestPropertyDrafts.values()) {
        if (draft.transformNode !== node) continue;
        draft.confirmed.state = draft.read();
        draft.write(draft.next);
      }
      if (this.activePropertyEdit?.transformNode === node) this.activePropertyEdit.restore();
      for (const draft of this.latestTransformDrafts.values()) {
        if (draft.group.node === node) this.applyTransformDraft(draft);
      }
    });
  }

  // Replace the whole group in one guarded write. Do not publish a new shape
  // until the server has checked dependent placements, including closed scenes.
  async changeMeshShape(node: SceneNode, type: MeshShape) {
    const componentType = ComponentType.Mesh;
    const owner = node.sceneObject.components.Mesh as MeshProps | undefined;
    if (this.sceneHistoryPending || !this.isOpenPlacement(node) || !owner || owner.geometry.type.get() === type) return;
    const objectId = node.sceneObject.id;
    const base = node.sceneObject.isTopLevel && !node.modifierNode;
    const modifier = base ? undefined : node.getTopLevelModifierNode()?.modifierNode;
    if (!base && !modifier) return;
    const wasSaving = this.propertySavePending;
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('mesh-shape', 'Could not change the mesh shape.', async () => {
        if (wasSaving && this.saves.errors.has('component-property-edit')) {
          throw new Error('Resolve the component property save failure first.');
        }
        if (!this.isOpenPlacement(node) || node.sceneObject.components.Mesh !== owner) {
          throw new Error('The Mesh component changed before the shape could be saved.');
        }
        const geometry = replacementGeometry(owner.geometry.settings, type);
        const placement = modifier && {
          address: Scene.overrideAddress(node, modifier), modifier, objectId, componentType,
          target: { nodeId: node.id, sceneId: node.sceneId },
        };
        const propagate = this.preparePropagation(objectId, componentType, placement ? node : undefined);
        await this.persistPropertyDrafts([{
          componentType, objectId, path: ['geometry'], value: { value: geometry },
          defaultValue: undefined, placement,
        }], 'Change Mesh Shape');
        propagate();
      });
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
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
    this.cancelViewportInput();
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('component-presence', 'Could not save the component change.', async () => {
        if (wasSavingProperty && this.saves.errors.has('component-property-edit')) {
          throw new Error('Resolve the component property save failure first.');
        }
        const components = this.objects.get(objectId)?.components;
        if (added && ((componentType === ComponentType.Mesh && components?.has(ComponentType.Cube))
          || (componentType === ComponentType.Cube && components?.has(ComponentType.Mesh)))) {
          throw new Error('Cube and Mesh cannot share a scene object.');
        }
        const saved = components?.get(componentType);
        const snapshot = props ?? saved;
        if (!snapshot || (added && saved)) {
          throw new Error('The component is already in the requested state.');
        }
        const edit: ComponentPresenceEdit = { kind: 'component-presence', added, objectId, componentType, props: snapshot };
        if (componentType === ComponentType.ReflectionProbe && this.rootStack.length === 1) {
          edit.selectProbe = added ? !this.activeProbe : this.activeProbeNode === node;
        }
        await this.persistComponentPresence(edit, false);
        this.refreshSavedObject(objectId, componentType);
        const verb = added ? 'Add' : 'Remove';
        this.recordSceneEdit(edit, verb + ' ' + propertyLabel(componentType));
      });
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async persistComponentPresence(edit: ComponentPresenceEdit, reverting: boolean) {
    const { objectId, componentType, props, restoreToken } = edit;
    const object = this.objects.get(objectId);
    if (!object) throw new Error('The scene object is unavailable.');
    const adding = edit.added !== reverting;
    const response = await Http.put<unknown, { restoreToken?: string } & Partial<ProbeState>>(
      `/api/scene-objects/${objectId}/components/${componentType}/presence`, {
        previous: adding ? null : props,
        value: adding ? props : null,
        ...(adding && restoreToken && { restoreToken }),
        ...(edit.selectProbe && { probeSelection: { sceneId: this.id, expectedRevision: this.activeProbeRevision } }),
      },
    );
    if (!response.ok) {
      throw new Error(await response.errorMessage('The component change was rejected.'));
    }
    const result = await response.body();
    edit.restoreToken = result.restoreToken;
    if (result.activeProbeRevision !== undefined) {
      this.bindActiveProbe({
        activeProbe: result.activeProbe ?? null, activeProbeRevision: result.activeProbeRevision,
      });
    }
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
    if (componentType === ComponentType.Light) this.lightingPreview.exit();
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
    const transformNode = componentType === ComponentType.Transform ? node : undefined;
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
        field, key, transformNode, objectId, componentType, path, defaultValue, placement, confirmed, read, write,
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
        field, key, transformNode, objectId, componentType, path, defaultValue, placement, confirmed, read, write,
        next: { value, override: false }, value: null,
      };
    }
    return { key, transformNode, path, definition, before, confirmed, prepare, prepareRemoval, read, write };
  }

  beginPropertyEdit<T extends ComponentPropertyValue>(
    node: SceneNode, target: ComponentPropertyTarget<T>, mode: 'live' | 'deferred' = 'live',
    onEnd?: (committed: boolean) => void,
  ): PropertyEdit<T> | undefined {
    this.finishPropertyEdits();
    const binding = this.bindProperty(node, target);
    if (!binding) return;
    const component = node.sceneObject.components[target.componentType];
    let before: FieldState = binding.before;
    let draft: ComponentPropertyDraft | undefined;
    const live = mode === 'live';
    let invalid = false;
    // Reuse the same identity across keystrokes. Only a transition to or
    // from a changed value needs to invalidate the toolbar.
    const preview = {
      field: target.field, componentType: target.componentType, path: binding.path,
      commit: () => {
        if (!current() || invalid || !draft || !this.isOpenPlacement(node)
          || comparer.structural(before.value, draft.next.value)) {
          active.cancel();
          return false;
        }
        this.activePropertyEdit = undefined;
        onEnd?.(true);
        this.stageProperties([draft], 'discrete', live && before.override === draft.next.override);
        runInAction(() => { this.changedPreview = undefined; });
        return true;
      },
    };
    const updatePreview = () => {
      const changed = draft && !comparer.structural(before.value, draft.next.value);
      if (changed && binding.transformNode) this.cancelCameraPilot?.(binding.transformNode);
      runInAction(() => { this.changedPreview = changed ? preview : undefined; });
    };
    const active = {
      get before() { return before; },
      key: binding.key, transformNode: binding.transformNode,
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
          onEnd?.(false);
        });
      },
    };
    this.activePropertyEdit = active;
    const current = () => this.activePropertyEdit === active && !this.sceneHistoryPending
      && node.sceneObject.components[target.componentType] === component;
    return {
      // Keep the last valid preview visible without allowing indirect commits
      // (such as a history command) to save a prefix of an invalid input.
      invalidate: () => { invalid = true; },
      preview: value => {
        if (!current()) return false;
        const candidate = binding.prepare(value);
        if (!candidate) return false;
        invalid = false;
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
        invalid = false;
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
    if (first.transformNode) this.cancelCameraPilot?.(first.transformNode);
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

  private async persistPropertyDrafts(drafts: PropertyWrite[], label?: string) {
    const [{ objectId, componentType, placement }] = drafts;
    if (placement) {
      const { address, modifier, target } = placement;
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
      this.recordSceneEdit(edit, label ?? 'Change ' + overrideLabel(componentType));
      return;
    }

    const changes = drafts.map(({ path, value, defaultValue }) => {
      const before = this.savedComponentProperty(objectId, componentType, path);
      return { path, before, after: before === null && comparer.structural(value?.value, defaultValue) ? null : value };
    });
    if (changes.some(({ before, after }) => !comparer.structural(before, after))) {
      const edit: ComponentPropertyEdit = { kind: 'component-property', objectId, componentType, changes };
      await this.persistComponentProperties(edit, false);
      this.recordSceneEdit(edit, label ?? componentEditLabel(changes.map(({ path }) => path), componentType));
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
    });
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

  // Commit a complete local edit. Leave live previews to the gesture owner and publish only confirmed fields.
  async commitTransform(node: SceneNode, patch: TransformPatch, label?: string): Promise<boolean> {
    if (this.sceneHistoryPending || !this.isOpenPlacement(node)) return false;
    const componentType = ComponentType.Transform;
    const objectId = node.sceneObject.id;
    const owned = node.sceneObject.isTopLevel && !node.modifierNode;
    const modifier = owned ? undefined : node.getTopLevelModifierNode()?.modifierNode;
    if (!owned && !modifier) return false;
    const placement = modifier && {
      modifier, address: Scene.overrideAddress(node, modifier), objectId, componentType,
      target: { nodeId: node.id, sceneId: node.sceneId },
    };
    // Snapshot before awaiting the queue. Camera and gizmo callers can reuse their scratch vectors.
    const vectors: { channel: TransformChannel; value: number[] }[] = [];
    for (const channel of Object.keys(patch) as TransformChannel[]) {
      if (!Object.hasOwn(transformLabels, channel)) return false;
      try {
        vectors.push({ channel, value: transformProperties.fields[channel].codec.decode(patch[channel]) });
      } catch (error) {
        if (error instanceof TypeError) return false;
        throw error;
      }
    }
    if (!vectors.length) return false;
    const parent = node.parent;
    this.cancelCameraPilot?.(node);
    this.cancelViewportDrag?.();
    const revision = node.renderNode.worldRevision;
    if (this.changedPreview && !this.changedPreview.commit()) return false;
    const wasSaving = this.transformSavePending;
    const wasSavingProperty = this.propertySavePending;
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    let saved = false;
    try {
      await this.saves.enqueue('transform-command', 'Could not save the transform.', async () => {
        if ((wasSaving && this.saves.errors.has('transform-edit'))
          || (wasSavingProperty && this.saves.errors.has('component-property-edit'))) return;
        const base = this.objects.get(objectId)?.components.get(componentType);
        if (!base || !this.isOpenPlacement(node) || node.parent !== parent || node.sceneObject.id !== objectId
          || node.renderNode.worldRevision !== revision
          || (placement && (node.getTopLevelModifierNode()?.modifierNode !== modifier
            || !comparer.structural(placement.address, Scene.overrideAddress(node, placement.modifier))))) {
          throw new Error('The target or its parent changed before the transform could be saved.');
        }
        const fields = resolveFields(componentType, base, placementLayers(node));
        const writes: PropertyWrite[] = [];
        for (const { channel, value } of vectors) {
          const field = transformProperties.fields[channel];
          const prior = field.codec.decode(fields.get(channel)?.value ?? field.defaultValue);
          if (sameTransformVector(channel, prior, value)) continue;
          writes.push({
            objectId, componentType, placement, path: [channel], value: { value }, defaultValue: field.defaultValue,
          });
        }
        if (!writes.length) return;
        const propagate = this.preparePropagation(objectId, componentType, placement ? node : undefined);
        await this.persistPropertyDrafts(writes, label ?? (placement ? undefined : 'Change Transform'));
        saved = true;
        propagate();
      });
      return saved;
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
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

    this.cancelCameraPilot?.(node);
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
    this.flushEnvironmentDraft();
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
    });
    void save.then(() => {
      if (this.latestTransformDrafts.get(key) === draft) {
        this.latestTransformDrafts.delete(key);
        if (restorePreview || this.saves.errors.has('transform-edit')) {
          this.restoreTransform(node);
        }
      }
      runInAction(() => { this.transformWrites--; });
    });
  }

  // Monotonic within an open scene, including undo, redo and history branches.
  editRevision = 0;

  private recordSceneEdit(edit: SceneEdit, label: string) {
    runInAction(() => {
      this.editRevision++;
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

    this.cancelViewportInput();
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    let moveError: Error | undefined;
    try {
      await this.saves.enqueue('scene-move', 'Could not move the scene node.', async () => {
        try {
          const move = await node.reparent(newParent);
          if (move) {
            this.references.moved();
            await this.refreshSelections();
            this.recordSceneEdit({ kind: 'reparent', ...move }, 'Move ' + node.sceneObject.name.get());
          }
        } catch (error) {
          // Show initial move failures in the scene drop dialog.
          moveError = error instanceof Error ? error : new Error('Could not move the scene node.');
        }
      });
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
    });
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
        const renamed = { ...descriptor, name: reverting ? edit.before : edit.after };
        const response = await Http.patch(`/api/scene-objects/${objectId}`, renamed);
        if (!response.ok) throw new Error(await response.errorMessage('The rename was rejected.'));
        const current = this.objects.get(objectId);
        if (current) current.descriptor = renamed;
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
    const move = await node.reparent(destination, edit.referenceHistory);
    edit.referenceHistory = move?.referenceHistory;
    this.references.moved();
  }

  async stepSceneHistory(direction: 'undo' | 'redo'): Promise<void> {
    this.lightingPreview.exit();
    this.cancelCameraPilot?.();
    if (direction === 'undo' ? !this.canUndoScene : !this.canRedoScene) {
      return;
    }
    this.cancelViewportDrag?.();
    // A toolbar click may already have committed on blur. Direct commands
    // must commit the focused edit once before replaying the save queue.
    const preview = this.changedPreview;
    if (preview && !preview.commit()) return;
    const prior = this.sceneUndo.at(-1);
    const savingEnvironment = this.environmentDraft ?? this.environmentWrites.at(-1);
    const wasSaving = this.transformSavePending;
    const wasSavingProperty = this.propertySavePending;
    const pendingObjects = [...this.pendingObjectWrites.keys()];
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('scene-history', `Could not ${direction} the scene edit.`, async () => {
        if ((wasSaving && this.saves.errors.has('transform-edit'))
          || (wasSavingProperty && this.saves.errors.has('component-property-edit'))
          || (savingEnvironment && this.saves.errors.has('environment:' + savingEnvironment.field))
          || pendingObjects.some((key) => this.saves.errors.has(key))) {
          return;
        }
        const from = direction === 'undo' ? this.sceneUndo : this.sceneRedo;
        const to = direction === 'undo' ? this.sceneRedo : this.sceneUndo;
        const edit = from.at(-1);
        if (!edit || ((preview || savingEnvironment) && edit === prior)) {
          return;
        }
        const reverting = direction === 'undo';
        let propagate: (() => void) | undefined;
        if (edit.kind === 'environment') {
          if (!comparer.structural(this.environment, reverting ? edit.after : edit.before)) {
            throw new Error('The scene environment changed since this edit.');
          }
          await this.persistEnvironment(reverting ? edit.before : edit.after);
        } else if (edit.kind === 'apply-lighting') {
          const token = await this.persistAppliedLighting(edit.preset, edit.token);
          if (!token) throw new Error('Could not replay the lighting edit.');
          edit.token = token;
        } else if (edit.kind === 'lighting-presets') {
          const token = await this.persistLightingPresets({ token: edit.token });
          if (token) edit.token = token;
        } else if (edit.kind === 'default-camera' || edit.kind === 'active-probe') {
          const token = await this.persistSelection(edit.kind, { token: edit.token });
          if (token) edit.token = token;
        } else if (edit.kind === 'transform') {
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
          this.requireSavedPrefab(edit.objectId);
          const result = await this.updateOverride(edit.address, { replayApply: { token: edit.token, direction } });
          this.updateAppliedOverrideCache(edit, modifier, result);
        } else if (edit.kind === 'transfer-override') {
          propagate = this.preparePropagation(edit.objectId, edit.componentType);
          await this.replayOverrideTransfer(edit, direction);
        } else if (edit.kind === 'reparent') {
          await this.replayReparent(edit, reverting);
          await this.refreshSelections();
        } else if (edit.kind === 'convert-prefab') {
          await this.replayConversion(edit, direction);
        } else {
          await this.replaySubtree(edit, reverting);
          await this.refreshSelections();
        }
        runInAction(() => {
          from.pop();
          this.editRevision++;
          to.push(edit);
        });
        if (edit.kind === 'component-presence') this.refreshSavedObject(edit.objectId, edit.componentType);
        propagate?.();
      });
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private async persistTransform(
    objectId: number, channel: TransformChannel, axis: 0 | 1 | 2 | undefined, values: number[], expected?: number[],
  ) {
    const type = ComponentType.Transform;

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
            if (this.pendingObjectWrites.has(key)) continue;
          }
          const after = resolveFields(type, base(), layers);
          const target = node.sceneObject;
          Scene.applyFields(target, type, changedFields(before, after, fallback, type));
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

  private refreshSavedObject(objectId: number, type: ComponentType) {
    try {
      this.rebuildSceneObject(objectId, type);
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

      scene.presetState = readLightingPresets(body.lightingPresets === undefined ? descriptor : body);
      scene.environmentState = readSceneEnvironment(body, descriptor);
      scene.processNodeResponse(body)
      scene.supportsInitialTransform = body.supportsInitialTransform === true;

      scene.probeState = {
        activeProbe: body.activeProbe === undefined ? descriptor.activeProbe ?? null : body.activeProbe,
        activeProbeRevision: body.activeProbeRevision ?? descriptor.activeProbeRevision ?? 0,
      };
      scene.cameraState = {
        defaultCamera: body.defaultCamera === undefined ? descriptor.defaultCamera ?? null : body.defaultCamera,
        defaultCameraRevision: body.defaultCameraRevision ?? descriptor.defaultCameraRevision ?? 0,
      };
      await scene.pushTree(body.root.id, body.root.sceneId)
    } else {
      scene.presetState = readLightingPresets(descriptor);
      scene.environmentState = readSceneEnvironment(descriptor);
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
    // A later malformed descendant can abort expansion after earlier siblings
    // have already acquired renderer resources, before the tree is indexed.
    let partial: SceneNode | undefined;
    try {
      return this.expandTree(rootNodeId, rootSceneId, parent, root => { partial = root; });
    } catch (error) {
      if (partial) {
        partial.detachSelf();
        this.indexSubtree(partial, false);
      }
      throw error;
    }
  }

  private expandTree(
    rootNodeId: number, rootSceneId: number, parent: SceneNode | undefined, onRoot: (node: SceneNode) => void,
  ) {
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
            root = node;
            onRoot(root);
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
    objectId: number, componentType: ComponentType, only?: SceneNode,
  ) {
    // Rebuild scene object using new descriptor and modifications
    const object = this.objects.get(objectId)

    if (object === undefined) {
      throw new Error('object not found')
    }

    for (const node of only ? [only] : this.placements.get(objectId) ?? []) {
      const descriptor = object.components.get(componentType)

      if (descriptor === undefined) {
        runInAction(() => {
          if (componentType === ComponentType.Camera) this.cameras.delete(node);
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
          if (componentType === ComponentType.Camera) this.cameras.add(node);
        });
      } else node.sceneObject.updateComponent(componentType, descriptor, false, true);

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
    const { address, target, objectId } = edit;
    for (const node of this.placements.get(objectId) ?? []) {
      if (node.id !== target.nodeId || node.sceneId !== target.sceneId) continue;
      const owner = placementLayers(node).at(-1);
      const modifier = owner?.entry.modifier;
      if (modifier?.id === address.modifierNodeId && modifier.sceneId === address.sceneId
        && owner?.pathId === address.pathId) return { node, modifier };
    }
    throw new Error('The prefab override no longer matches the open scene hierarchy.');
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
    if (componentType === ComponentType.Light) this.lightingPreview.exit();
    if (componentType === ComponentType.Transform) this.cancelCameraPilot?.(node);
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
      });
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  private requireSavedPrefab(objectId: number) {
    if (!this.objects.has(objectId)) {
      throw new Error('Could not find the base scene object.');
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
    const location: OverrideEditLocation = {
      address, componentType, objectId: node.sceneObject.id, target: { nodeId: node.id, sceneId: node.sceneId },
    };
    if (componentType === ComponentType.Light) this.lightingPreview.exit();
    if (componentType === ComponentType.Transform) this.cancelCameraPilot?.(node);
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('apply-override', 'Could not apply the override.', async () => {
        this.requireSavedPrefab(location.objectId);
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
      });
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
    const { address, destination, token } = edit;
    const { node, modifier: sourceModifier } = this.findOverrideNode(edit);
    const entry = placementLayers(node).find(({ entry: { modifier }, pathId }) =>
      modifier.id === destination.modifierNodeId && modifier.sceneId === destination.sceneId
      && pathId === destination.pathId)?.entry;
    if (!entry) {
      throw new Error('The destination override no longer matches the open scene hierarchy.');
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
    if (componentType === ComponentType.Light) this.lightingPreview.exit();
    if (componentType === ComponentType.Transform) this.cancelCameraPilot?.(node);
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      await this.saves.enqueue('transfer-override', 'Could not transfer the override.', async () => {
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
      });
    } finally {
      runInAction(() => { this.sceneHistoryPending = false; });
    }
  }

  getApplyTargets(node: SceneNode, componentType: ComponentType, propertyPath?: string) {
    if (componentType === ComponentType.Mesh && propertyPath?.startsWith('geometry.')
      && (node.sceneObject.components.Mesh as MeshProps | undefined)?.geometry.type.override) {
      // A replacement owns its parameters together. Applying one incompatible
      // leaf to the parent would create a mixed definition.
      propertyPath = 'geometry';
    }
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

  // Another scene may have edited a shared prefab while this scene was cached.
  // Read the hierarchy and selections from one snapshot before reusing the scene.
  async refreshCachedSelections() {
    if (this.rootStack.length !== 1 || !this.hasSelections || !this.root) return;
    if (!await this.navigateTree(this.root.id, this.id, [], true)) {
      throw new Error(this.treeError ?? 'Could not reload scene selections.');
    }
  }

  private async navigateTree(nodeId: number, sceneId: number, stack: SceneInterface['rootStack'], reload = false) {
    this.cancelViewportInput();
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

    runInAction(() => { this.treeError = null });
    const previousNodes = this.nodes;
    const previousObjects = this.objects;
    let state = this.cameraState;
    let presets = this.presetState;
    let probe = this.probeState;
    let environment = this.environmentState;
    try {
      if (reload) {
        const response = await Http.get<NodesResponse2>(`/api/tree-nodes/${sceneId}/${nodeId}`);
        if (!response.ok) throw new Error('Could not refresh the scene hierarchy.');
        const body = await response.body();
        if (request !== this.treeNavigation) return false;
        this.nodes = new Map();
        this.objects = new Map();
        this.processNodeResponse(body);
        if (sceneId === this.id) presets = readLightingPresets(body);
        if (sceneId === this.id) environment = readSceneEnvironment(body, environment);
        probe = { activeProbe: body.activeProbe ?? null, activeProbeRevision: body.activeProbeRevision ?? 0 };
        state = { defaultCamera: body.defaultCamera ?? null, defaultCameraRevision: body.defaultCameraRevision ?? 0 };
      }
      const tree = await this.createTree(nodeId, sceneId);
      if (!tree || request !== this.treeNavigation) {
        if (tree) this.indexSubtree(tree, false);
        return false;
      }

      runInAction(() => {
        this.saves.errors.clear();
        if (this.renderedScene) this.removeScene();
        if (this.root) this.indexSubtree(this.root, false);
        this.selectedNode = null;
        this.draggingNode = null;
        this.rootStack = [...stack, { id: tree.id, sceneId: tree.sceneId }];
        this.references.clear();
        this.root = tree;
        this.bindDefaultCamera(state);
        this.bindActiveProbe(probe);
        this.presetState = presets;
        this.environmentState = environment;
        this.placements.clear();
        this.indexSubtree(tree, true);
      });
      return true;
    } catch (error) {
      if (request === this.treeNavigation) {
        runInAction(() => {
          this.nodes = previousNodes;
          this.objects = previousObjects;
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
    if (!previous) return Promise.resolve(false);
    const reload = this.rootStack.length === 2 && this.hasSelections;
    return this.navigateTree(previous.id, previous.sceneId, this.rootStack.slice(0, -2), reload);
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
    this.cancelViewportInput();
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
      });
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
      const modifierId = body.removedItemId === undefined ? body.root.id : node.actualNodeId;
      this.references.converted(node, replacement, modifierId, body.deletedNodes ?? []);
      if (selected) {
        this.setSelected(replacement);
      }
    } else {
      this.references.removed(node);
    }
    await this.refreshSelections();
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

    this.cancelViewportInput();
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
      });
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
      ...this.cameraState,
      ...this.presetState,
      ...this.probeState,
      ...sceneEnvironmentState.encode(this.environmentState),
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
    if (this.root === this.renderedScene) return;
    if (this.renderedScene) this.removeScene();

    if (this.root) {
      store.mainView.addSceneNode(this.root.renderNode);
      store.mainView.clock.restart();

      if (this.rootStack.length === 1) {
        const runtime = new SceneEnvironmentRuntime(
          () => this.environmentPreview,
          id => store.project.getItemByItemId(id, ProjectItemType.Environment) as EnvironmentProjectItem | undefined,
        );
        runInAction(() => { this.environmentRuntime = runtime; });
        store.mainView.environment = runtime;
        const probe = new SceneProbeRuntime(this, store.mainView);
        const projectId = store.project?.projectId;
        const indirect = projectId === undefined ? undefined : new SceneIndirectRuntime(this,store.mainView,projectId);
        runInAction(() => {
          this.probeRuntime = probe;
          this.indirectRuntime = indirect;
        });
      }
      this.renderedScene = this.root
    }
  }

  removeScene() {
    this.cancelViewportInput();
    // A late prefab navigation must not put an inactive scene back on screen.
    this.treeNavigation++;
    if (this.renderedScene) {
      const playback = store.mainView.playback;
      if (playback?.root === this.renderedScene) {
        playback.stop();
        store.mainView.playback = undefined;
      }
      this.probeRuntime?.dispose();
      this.indirectRuntime?.dispose();
      runInAction(() => {
        this.probeRuntime = undefined;
        this.indirectRuntime = undefined;
      });
      if (this.environmentRuntime) {
        if (store.mainView.environment === this.environmentRuntime) store.mainView.environment = undefined;
        this.environmentRuntime.dispose();
        runInAction(() => { this.environmentRuntime = undefined; });
      }
      store.mainView.removeSceneNode(this.renderedScene.renderNode, true);
      this.renderedScene = undefined
    }
  }

  dispose() {
    this.removeScene();
    runInAction(() => {
      if (this.root) this.indexSubtree(this.root, false);
      this.references.clear();
      this.root = undefined;
      this.cameraBinding = { status: 'unassigned' };
      this.probeBinding = { status: 'unassigned' };
      this.rootStack = [];
      this.selectedNode = null;
      this.draggingNode = null;
    });
  }

  removeNode(node: SceneNode, deletedNodeIds: number[], token?: string) {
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
    this.references.removed(node, token);
  }

  async deleteNode(node: SceneNode): Promise<void> {
    if (!node.canDelete) {
      throw new Error('Only nodes owned by the current scene can be deleted.');
    }
    if (this.sceneHistoryPending) {
      throw new Error('Wait for the current scene edit to finish.');
    }

    this.cancelViewportInput();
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
        runInAction(() => { this.removeNode(node, result.deletedNodeIds, result.historyToken); });
        await this.refreshSelections();
      });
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
      runInAction(() => { this.removeNode(target, result.deletedNodeIds, result.historyToken); });
    } else {
      const response = await Http.post<{ token: string }, ReplayResponse<SubtreeResponse>>(`${url}/restore`, { token });
      if (!response.ok) {
        throw new Error(await response.errorMessage('Could not restore the subtree.'));
      }
      const result = await response.body();
      edit.token = result.historyToken;
      const restored = await this.attachSavedSubtree(result, target);
      if (restored) this.references.restored(restored, token);
    }
  }

  async addChild(
    component: { type: ComponentType, props: PropsBase } | undefined,
    name: string,
    parent: SceneNode,
    initial?: InitialTransform,
  ) {
    if (this.sceneHistoryPending) {
      return;
    }
    if (initial && (!this.supportsInitialTransform || !this.isOpenPlacement(parent))) return;
    const navigation = this.treeNavigation;
    const revision = initial && parent.renderNode.worldRevision;
    const { descriptor: parentDescriptor, modifierNode } = parent.getParentDescriptor()

    const payload = {
      ...parentDescriptor,
      name,
      transform: initial && { translate: [...initial.translate], rotate: [...initial.rotate] },
      component: component
        ? {
          type: component.type,
          props: component.props.toDescriptor(false),
        }
        : undefined,
    }

    const sceneId = modifierNode?.modifierNode?.sceneId ?? parent.sceneId

    if (initial && this.changedPreview && !this.changedPreview.commit()) return;
    const wasSaving = this.transformSavePending;
    const wasSavingProperty = this.propertySavePending;
    this.cancelViewportInput();
    this.finishPropertyEdits();
    runInAction(() => { this.sceneHistoryPending = true; });
    try {
      let subtree: SceneNode | undefined;
      await this.saves.enqueue('scene-create', 'Could not create the scene node.', async () => {
        if (initial) {
          if ((wasSaving && this.saves.errors.has('transform-edit'))
            || (wasSavingProperty && this.saves.errors.has('component-property-edit'))) return;
          if (navigation !== this.treeNavigation || !this.isOpenPlacement(parent)
            || parent.renderNode.worldRevision !== revision || !parent.renderNode.invertible
            || !comparer.structural(parent.getParentDescriptor().descriptor, parentDescriptor)) {
            throw new Error('The parent changed before the object could be created.');
          }
        }
        const response = await Http.post<unknown, SubtreeResponse>(`/api/scene-objects/${sceneId}`, payload);
        if (!response.ok) {
          throw new Error(await response.errorMessage('The scene creation was rejected.'));
        }
        const body = await response.body();
        if (body.historyToken) {
          this.recordSceneEdit({
            kind: 'create', sceneId, nodeId: body.root.id, parent: parentDescriptor, token: body.historyToken,
          }, initial && component?.type === ComponentType.Camera ? 'Create Camera from View' : 'Create ' + name);
        } else {
          runInAction(() => { this.sceneRedo = []; });
        }
        subtree = await this.attachSavedSubtree(body, parent);
      });
      return initial && navigation !== this.treeNavigation ? undefined : subtree;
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
