import type LightingPreview from '../LightingPreview';
import type { LightingPresetState, LightingPreset } from '../LightingPresets';
import type SceneIndirectRuntime from '../SceneIndirectRuntime';
import type SceneProbeRuntime from '../SceneProbeRuntime';
import type SceneEnvironmentRuntime from '../../Environment/SceneEnvironmentRuntime';
import type {
  EnvironmentNumericField, SceneEnvironment, SceneEnvironmentState,
} from '../../Properties/SceneEnvironment';
import type { MeshShape } from '../../Properties/Mesh';
import { type FolderInterface, type ProjectItemType } from '../../Project/Types/types';
import type { ParticleSystemPropsDescriptor } from '../../Renderer/ParticleSystem/Types';
import { type PSString } from '../../Renderer/Properties/Property';
import type { PropertyBaseInterface } from '../../Renderer/Properties/Types';
import type {
  ComponentDescriptor, ComponentPropsDescriptor, ComponentType, LightPropsDescriptor,
  SceneObjectComponent as SceneObjectComponent,
} from '../../Renderer/Types';
import type { SceneObjectReference, ReferenceBinding } from '../SceneObjectReference';
import type { ReferenceRemapper } from '../ReferenceRemapper';
import type SceneNode from './SceneNode';
import type PropsBase from '../../Renderer/Properties/PropsBase';

export enum SceneItemType {
  SceneObject = 'SceneObject',
  ParticleSystem = 'ParticleSystem',
  Light = 'Light',
}

export type PrefabDescriptor = {
  id: number;
  name: string;
  prefab: {
    root?: PrefabNodeDescriptor;
  };
};

export type PrefabNodeDescriptor = {
  id: number;
  name: string;
  components: ComponentDescriptor[];
  transformProps?: TransformPropsDescriptor;
  nodes: PrefabNodeDescriptor[];
};

export type SceneId = number;
export type NodeId = number;

export interface SceneInterface {
  cancelViewportDrag?: () => void;
  // With a Transform target, interrupt only a pilot that depends on this placement.
  cancelCameraPilot?: (transform?: SceneNode) => void;
  readonly references: ReferenceRemapper;
  readonly cameraPlacements: ReadonlySet<SceneNode>;
  readonly environment: Readonly<SceneEnvironment>;
  readonly environmentPreview: Readonly<SceneEnvironment>;
  setEnvironmentAsset(assetId: number | null): void;
  setEnvironmentBackgroundMode(mode: SceneEnvironment['backgroundMode']): void;
  previewEnvironment(field: EnvironmentNumericField, value: number): void;
  finishEnvironmentEdit(field: EnvironmentNumericField, cancel?: boolean): void;
  readonly environmentRuntime: SceneEnvironmentRuntime | undefined;
  readonly environmentRevision: number;
  readonly indirectRuntime?: SceneIndirectRuntime;
  readonly probeRuntime?: SceneProbeRuntime;
  readonly probeEditPending: boolean;
  readonly lightingPreview: LightingPreview;
  readonly lightingPresets: readonly LightingPreset[];
  readonly lightingPresetsRevision: number;
  applyLightingPreset(id: string): Promise<void>;
  setLightingPresets(presets: readonly LightingPreset[]): Promise<void>;
  readonly activeProbe: SceneObjectReference | null;
  readonly activeProbeRevision: number;
  readonly activeProbeNode: SceneNode | undefined;
  readonly activeProbeStatus: ReferenceBinding['status'];
  setActiveProbe(node: SceneNode | null): Promise<void>;
  readonly defaultCamera: SceneObjectReference | null;
  readonly defaultCameraRevision: number;
  readonly defaultCameraNode: SceneNode | undefined;
  readonly defaultCameraStatus: ReferenceBinding['status'];
  readonly defaultCameraRuntime: SceneNode['cameraRuntime'];
  setDefaultCamera(node: SceneNode | null): Promise<void>;
  name: string;

  id: number;

  root: SceneNode | undefined;

  rootStack: Pick<SceneNode, 'id' | 'sceneId'>[];

  selectedNode: SceneNode | null;

  draggingNode: SceneNode | null;

  getInheritedObject(node: SceneNode): SceneObjectInterface | undefined

  processModifications(modifications: (ModificationEntry & { sceneId: number, nodeId: number })[]): void

  updateCachedParent(sceneId: number, nodeId: number, oldParentId: number | null, newParentId: number | null): void;

  createTree(rootNodeId: number, rootSceneId: number, parent?: SceneNode): Promise<SceneNode | undefined>;

  pushTree(nodeId: number, sceneId: number): Promise<boolean>

  popTree(): Promise<boolean>

  createPrefab(node: SceneNode, folder: FolderInterface): Promise<void>;

  instantiatePrefab(sceneId: number, parent: SceneNode): Promise<void>;

  readonly supportsInitialTransform: boolean;

  addChild(
    component: { type: ComponentType, props: PropsBase } | undefined,
    name: string,
    parent: SceneNode,
    initial?: InitialTransform,
  ): Promise<SceneNode | undefined>

  deleteNode(node: SceneNode): Promise<void>;

  setSelected(node: SceneNode | null): void;

  refreshCachedSelections(): Promise<void>;
  renderScene(): void;

  removeScene(): void;

  dispose(): void;

  addNewItem(type: SceneItemType): void;

  readonly saveErrors: ReadonlyMap<string, string>;
  readonly pendingSaves: Promise<void>;
  readonly editRevision: number;
  readonly sceneHistoryPending: boolean;
  readonly transformSavePending: boolean;
  readonly canUndoScene: boolean;
  readonly canRedoScene: boolean;
  readonly undoSceneLabel: string;
  readonly redoSceneLabel: string;

  setTransformAxis(node: SceneNode, channel: TransformChannel, axis: 0 | 1 | 2, value: number): void;

  finishTransformAxis(node: SceneNode, channel: TransformChannel, axis: 0 | 1 | 2): void;

  commitTransform(node: SceneNode, patch: TransformPatch, label?: string): Promise<boolean>;

  setTransformPosition(node: SceneNode, position: [number, number, number]): void;

  finishTransformPosition(node: SceneNode, restore?: [number, number, number]): void;

  setTransformRotation(node: SceneNode, rotation: [number, number, number]): void;

  finishTransformRotation(node: SceneNode, restore?: [number, number, number]): void;

  isOpenPlacement(node: SceneNode): boolean;
  hasPendingOverride(field: object): boolean;
  finishComponentPropertyEdit(field: object): void;
  finishPropertyEdits(): void;

  changeMeshShape(node: SceneNode, type: MeshShape): Promise<void>;
  setComponentPresence(
    node: SceneNode, componentType: ComponentType, props: ComponentPropsDescriptor | null,
  ): Promise<void>;

  beginPropertyEdit<T extends ComponentPropertyValue>(
    node: SceneNode, target: ComponentPropertyTarget<T>, mode?: 'live' | 'deferred',
    onEnd?: (committed: boolean) => void,
  ): PropertyEdit<T> | undefined;

  setComponentProperty<T extends ComponentPropertyValue>(
    node: SceneNode, options: ComponentPropertyOptions<T>, value: T,
  ): void;

  setComponentProperties<T extends ComponentPropertyValue>(
    node: SceneNode, componentType: ComponentType, edits: ComponentPropertyInput<T>[],
  ): void;

  stepSceneHistory(direction: 'undo' | 'redo'): Promise<void>;

  moveNode(node: SceneNode, newParent: SceneNode): Promise<void>;

  renameNode(node: SceneNode, name: string): Promise<void>;

  readonly meshErrors: Map<SceneNode, string>;
  treeError: string | null;


  getApplyTargets(
    node: SceneNode,
    componentType: ComponentType,
    propertyPath?: string,
  ): { label: string, action: () => void, }[];
}

export const isTreeNode = (r: unknown): r is SceneNode => (
  (r as SceneNode)?.renderNode !== undefined
  && (r as SceneNode)?.sceneObject !== undefined
  && (r as SceneNode)?.children !== undefined
  // && (r as TreeNode)?.components !== undefined
)

export interface HeaderInterface {
  name: PSString
}

export type SceneObjectComponents = Record<string, SceneObjectComponent>

export interface SceneObjectInterface {
  id: number

  name: PSString;

  components: SceneObjectComponents;

  node?: SceneNode;

  get isTopLevel(): boolean;

  updateComponent(
    componentType: ComponentType,
    componentDescriptor: ComponentPropsDescriptor | string,
    override: boolean,
    reset?: boolean,
  ): void;

  removeComponent(componentType: ComponentType): void;

  isPrefabInstanceRoot(): boolean;

  get hasOverrides(): boolean;

  toDescriptor(overridesOnly: boolean): SceneObjectDescriptor | { name?: string };
}

export const isGameObject = (r: unknown): r is SceneObjectInterface => (
  r !== undefined && r !== null &&
  (r as SceneObjectInterface).components !== undefined
)

export type SceneObjectDescriptor = {
  id: number,
  name: string,
  components: string[],
}

export type ConnectedObject = { prefabNodeId: number, objectId: number }

export type PrefabInstanceDescriptor = {
  id: number;
  name: string;
  object: {
    prefabId: number;
    nodes?: PrefabInstanceNodeDesriptor[];
    connectedObjects?: ConnectedObject[]
  };
}

export type PrefabInstanceNodeDesriptor = {
  id: number;
  components: ComponentDescriptor[];
  transformProps?: TransformPropsDescriptor;
}

export const isPrefabInstanceDescriptor = (r: unknown): r is PrefabInstanceDescriptor => (
  r !== undefined && r !== undefined
  && (r as PrefabInstanceDescriptor).object?.prefabId !== undefined
)

export type PrefabPropsDescriptor = ParticleSystemPropsDescriptor | LightPropsDescriptor;

export type ConnectedObjectOverride = { connectedObject: SceneObjectInterface };
export type PropertyOverride = { property: PropertyBaseInterface };

export const isPropertyOverride = (r: unknown): r is PropertyOverride => (
  (r as PropertyOverride).property !== undefined
)

export type ObjectOverrides = {
  object: SceneObjectInterface,
  overrides: (ConnectedObjectOverride | PropertyOverride)[],
}

export type ProbeState = { activeProbe: SceneObjectReference | null, activeProbeRevision: number };
export type CameraState = { defaultCamera: SceneObjectReference | null, defaultCameraRevision: number };

export type SceneDescriptor = Partial<CameraState & ProbeState & SceneEnvironmentState & LightingPresetState> & {
  id: number,
  name: string,
  rootNodeId: number,
}

export type ComponentPropertyValue =
  number | boolean | string | readonly unknown[] | Record<string, unknown> | null | undefined;

export type PropertyEdit<T> = {
  invalidate(): void;
  preview(value: T): boolean;
  previewApplied(): boolean;
  commit(): void;
  cancel(): void;
};

export type ComponentPropertyTarget<T extends ComponentPropertyValue> = ComponentPropertyField<T> & {
  componentType: ComponentType;
};

export type ComponentPropertyOptions<T extends ComponentPropertyValue> = ComponentPropertyTarget<T> & {
  grouping: 'typing' | 'gesture' | 'discrete';
  previewApplied?: boolean;
};

// Removing placement membership is distinct from assigning a nullable value.
export type ComponentPropertyInput<T extends ComponentPropertyValue> = ComponentPropertyField<T> & (
  | { value: T; removeOverride?: never }
  | { removeOverride: true; value?: never }
);

type ComponentPropertyField<T extends ComponentPropertyValue> = {
  owner?: object;
  path: readonly string[];
  field: { get(): T; replace(value: T, override: boolean): void; readonly override?: boolean };
  validate?: (value: T) => boolean;
  defaultValue: T;
};

export type TransformChannel = 'translate' | 'rotate' | 'scale';

export type TransformPatch = Partial<Record<TransformChannel, readonly [number, number, number]>>;

export type InitialTransform = Required<Pick<TransformPatch, 'translate' | 'rotate'>>;

export type TransformPropsDescriptor = {
  static?: boolean;
  enabled?: boolean;
  translate?: number[];
  rotate?: number[];
  scale?: number[];
};

export enum ObjectType {
  NodeObject = 'Object',
  TreeNode = 'TreeNode',
  Tree = 'Tree',
  TreeInstance = 'TreeInstance',
  NodeObjectOverride = 'ObjectOverride',
}

// export type TreeNodeDescriptor = {
//   id: number,
//   name: string,
//   wrapperId?: number,
//   parentWrapperId?: number,
//   pathId?: number,
//   path?: number[],
//   children: TreeNodeDescriptor[],
// }

export type AddedNode = {
  nodeId: number,
  parentNodeId: number,
  pathId: number,
}

export type SceneObjectModifications = Record<string, Record<string, unknown> | string | undefined>

export type ModificationEntry = {
  pathId: number,
  sceneObject: SceneObjectModifications,
  addedNodes: number[],
}

export type TreeModifierDescriptor = {
  id: number,
  sceneId: number,
  rootNodeId: number,
  rootSceneId: number,
  modifications: ModificationEntry[],
}

export const isTreeModifierDescriptor = (r: unknown): r is TreeModifierDescriptor => (
  (r as TreeModifierDescriptor).rootNodeId !== undefined
)

export type TreeNodeDescriptor = {
  id: number,
  sceneId: number,
  sceneObjectId: number,
  children?: number[],
}

export const isTreeNodeDescriptor = (r: unknown): r is TreeNodeDescriptor => (
  (r as TreeModifierDescriptor)?.rootNodeId === undefined
)

export type NodesResponse2 = Partial<CameraState & ProbeState & SceneEnvironmentState & LightingPresetState> & {
  supportsInitialTransform?: boolean;
  root: {
    id: number,
    sceneId: number,
  }
  nodes: (TreeNodeDescriptor | TreeModifierDescriptor)[],
  objects: SceneObjectDescriptor[],
  components: ComponentDescriptor[],
  modifications?: (ModificationEntry & { sceneId: number, nodeId: number })[],
  deletedNodes?: { id: number, sceneId: number }[],
}

export type ItemResponse = {
  item: {
    id: number,
    name: string,
    type: ProjectItemType,
    itemId: number | null,
  },
} & NodesResponse2

