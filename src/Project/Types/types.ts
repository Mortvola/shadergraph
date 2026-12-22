import type { ParticleSystemInterface, ShaderRecord } from '../../Renderer/Types';
import type { GraphInterface } from '../../State/GraphInterface';
import type {
  GameObject2DInterface, MaterialItemInterface,
  ModelItemInterface,
  TextureInterface,
} from '../../State/types';
import type { SceneObjectInterface } from '../../Scene/Types/Types';
import type { SceneInterface } from '../../Scene/Types/Types';
import type SceneNode from '../../Scene/Types/SceneNode';
import type { EnvironmentMetadata } from './EnvironmentProjectItem';

export type ProjectItemLike =
  ProjectItemInterface<EnvironmentMetadata> |
  ProjectItemInterface<SceneObjectInterface> |
  ProjectItemInterface<GameObject2DInterface> |
  ProjectItemInterface<MaterialItemInterface> |
  ProjectItemInterface<TextureInterface> |
  ProjectItemInterface<GraphInterface> |
  ProjectItemInterface<ModelItemInterface> |
  ProjectItemInterface<ParticleSystemInterface> |
  ProjectItemInterface<ShaderRecord> |
  ProjectItemInterface<SceneInterface> |
  ProjectItemInterface<FolderInterface> |
  ProjectItemInterface<SceneNode>;

export enum ProjectItemType {
  Particle = 'particle',
  Model = 'model',
  Shader = 'shader',
  AnimationClip = 'animation-clip',
  Environment = 'environment',
  Texture = 'texture',
  Material = 'material',
  SceneObject = 'object',
  Folder = 'folder',
  Scene = 'scene',
  Object2D = 'object2D',
  TreeNode = 'tree-node',
}

export interface ProjectInterface {
  readonly projectId?: number;
  projectItems: FolderInterface | null

  selectedItem: ProjectItemLike | null

  getFolder(folder: FolderInterface): void;

  getItemByItemId(id: number, type: string): ProjectItemLike | undefined;

  createNewItem(
    name: string,
    type: ProjectItemType,
    folder: FolderInterface,
    payload?: unknown,
  ): Promise<ProjectItemLike | undefined>

  cancelNewItem(folder: FolderInterface): void;
}

export interface ProjectItemInterface<T> {
  id: number

  name: string

  type: ProjectItemType

  itemId: number | null

  parent: FolderInterface | null

  item: T | null

  changeName(name: string): Promise<boolean>

  delete(): Promise<void>

  getItem(): Promise<T | null>
}

export const isSceneItem = (r: ProjectItemLike | null | undefined): r is ProjectItemInterface<SceneInterface> => (
  r !== null && r !== undefined
  && (r.type === ProjectItemType.Scene)
)

export const isShaderItem = (r: ProjectItemLike | null | undefined): r is ProjectItemInterface<GraphInterface> => (
  r !== null && r !== undefined
  && (r.type === ProjectItemType.Shader)
)

export const isModelItem = (r: ProjectItemLike | null | undefined): r is ProjectItemInterface<ModelItemInterface> => (
  r !== null && r !== undefined
  && (r.type === ProjectItemType.Model)
)

export interface FolderInterface extends ProjectItemInterface<FolderInterface> {
  items: ProjectItemLike[]

  newItemType: ProjectItemType | null

  open: boolean;

  toggleOpen(): void;

  addItem(item: ProjectItemLike): void

  addItems(items: ProjectItemLike[]): void

  moveItem(item: ProjectItemLike): Promise<void>

  isAncestor(item: ProjectItemLike): boolean

  deleteItem(item: ProjectItemLike): Promise<void>
}

export const isFolder = (r: unknown): r is FolderInterface => (
  (r as FolderInterface).items !== undefined
)
