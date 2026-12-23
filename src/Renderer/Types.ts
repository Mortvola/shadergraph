import type { Vec3, Vec4, Mat4, Quat } from 'wgpu-matrix';
import type { StructuredView } from 'webgpu-utils';
import type { DrawableType } from './Drawables/DrawableInterface';
import type DrawableInterface from './Drawables/DrawableInterface';
import type { PropertyInterface, ShaderModuleSettings } from './ShaderBuilder/Types';
import type { ShaderDescriptor } from './shaders/ShaderDescriptor';
import type ShaderGraph from './ShaderBuilder/ShaderGraph';
import type { ParticleSystemPropsDescriptor } from './ParticleSystem/Types';
import type { MaterialItemInterface } from '../State/types';
import type ParticleSystemProps from './ParticleSystem/ParticleSystemProps';
import type ReflectionProbeProps from './Properties/ReflectionProbeProps';
import type { ProbeDescriptor } from './Properties/ReflectionProbeProps';
import type CameraProps from './Properties/CameraProps';
import type { CameraDescriptor } from './Properties/CameraProps';
import type LightProps from './Properties/LightProps';
import type AnimationPlayer from '../Animation/AnimationPlayer';
import type { PlayerDescriptor } from '../Animation/AnimationPlayer';
import type CubeProps from './Properties/CubeProps';
import type MeshProps from './Properties/MeshProps';
import type { MeshPropsDescriptor } from './Properties/MeshProps';
import type { AuthoredProperty, PSVec3Type } from './Properties/Property';
import type { ValueType } from './ShaderBuilder/GraphDescriptor';
import type { TransformPropsDescriptor } from '../Scene/Types/Types';
import type { ParticleView } from './RenderView';
import { type PropsBaseInterface } from './Properties/Types';
import type TransformProps from './Properties/TransformProps';

export interface RenderNodeInterface {
  nodes: RenderNodeInterface[];

  parentNode: RenderNodeInterface | null;

  readonly active: boolean;
  readonly enabled: boolean;
  readonly isStatic: boolean;
  readonly worldRevision: number;
  readonly hasWorldMotion: boolean;
  refreshMobility(): void;

  components: Set<ComponentInterface>;

  name: string;

  readonly translate: readonly number[];
  readonly scale: Readonly<Vec3>;
  readonly qRotate: Readonly<Quat>;
  readonly angles: readonly number[];
  readonly transform: Mat4;
  readonly inverseTransform: Mat4;
  readonly invertible: boolean;

  invalidateWorld(): void;
  markBranch(child?: RenderNodeInterface): void;
  updateTransforms(): void;
  beginBillboard(parent: Mat4, position: Vec4): void;
  finishTransform(): void;
  setPosition(x: number, y: number, z: number): void;
  setScale(x: number, y: number, z: number): void;

  sceneGraph: SceneGraphInterface | null;

  computeTransform(transform: Mat4, prepend?: boolean): void;

  setFromAngles(x: number, y: number, z: number): void;

  getTransform(): Mat4;

  addNode(node: RenderNodeInterface): void;

  removeNode(node: RenderNodeInterface): void;

  detachSelf(): void;

  addComponent(component: ComponentInterface): void;

  removeComponent(component: ComponentInterface): void;
}

export interface RenderPassInterface {
  addDrawable(component: DrawableComponentInterface, batch: DrawableInterface, material: MaterialInterface): void;
}

export type RenderPass2DInterface = object;

export interface SceneGraphInterface {
  rootRenderNode: RenderNodeInterface;

  addNode(node: RenderNodeInterface): void;

  nodeAdded(node: RenderNodeInterface): void;

  removeNode(node: RenderNodeInterface): void;

  nodeRemoved(node: RenderNodeInterface, keepBatches?: boolean): void;

  componentAdded(component: ComponentInterface): void;

  componentRemoved(component: ComponentInterface): void;
}

export interface RendererInterface {
  scene: SceneGraphInterface;

  decalPass: RenderPassInterface | null;

  deferredRenderPass: RenderPassInterface | null;

  transparentPass: RenderPassInterface | null;

  unlitRenderPass: RenderPassInterface | null;
}

export interface MaterialInterface {
  pipeline: PipelineInterface;

  color: Float32Array;

  decal: boolean;

  setBindGroups(passEncoder: GPURenderPassEncoder): void;

  setPropertyValues(stage: GPUShaderStageFlags, properties: PropertyInterface[]): void;

  updateProperty(stage: GPUShaderStageFlags, name: string, value: ValueType): void;
}

export interface DrawableComponentInterface {
  readonly renderNode: RenderNodeInterface | null;
  readonly emitter?: object;
  name: string;

  drawable: DrawableInterface;

  material: MaterialInterface;

  color: Float32Array;

  instanceIndex: number;

  castShadows: boolean;

  hitTest(origin: Vec4, vector: Vec4): { point: Vec4, t: number, drawable: DrawableInterface} | null;
}

export interface PipelineInterface {
  readonly mirroredPipeline?: GPURenderPipeline;
  pipeline: GPURenderPipeline;
  readonly writesBloom: boolean;

  vertexStageBindings: StageBindings | null

  fragmentStageBindings: StageBindings | null

  settings: ShaderModuleSettings
}

export type PipelineAttributes = object;

export type StageBindings = {
  binding: number,
  layout: GPUBindGroupLayout | null,
  properties: PropertyInterface[],
  structuredView: StructuredView | null,
}

export interface PipelineManagerInterface {
  getPipeline(
    drawableType: DrawableType,
    vertexProperties: PropertyInterface[],
    graph: ShaderGraph,
  ): Promise<PipelineInterface>
}

export interface ParticleSystemInterface extends ComponentInterface {
  update(time: number, elapsedTime: number, camera: ParticleView): Promise<void>

  removeParticles(): void
}

export type MaterialRecordDescriptor = {
  id: number,
  name: string,
  shaderId: number,
  properties: PropertyInterface[],
}

export type ShaderRecord = {
  id: number,
  name: string,
  descriptor: ShaderDescriptor,
}

export type ModelPropsDescriptor = object;

export type ParticleItem = {
  id: number,
}

export type DecalPropsDescriptor = object

export type DecalItem = {
  materialId?: number,
  width?: number,
  height?: number,

  onChange?: () => void,

  toDescriptor: () => ComponentDescriptor;
}

export enum ComponentType {
  Self = 'name',
  Transform = 'Transform',
  Drawable = 'Drawable',
  Light = 'Light',
  Camera = 'Camera',
  ReflectionProbe = 'ReflectionProbe',
  RangeCircle = 'RangeCircle',
  ParticleSystem = 'ParticleSystem',
  Mesh = 'Mesh',
  AnimationPlayer = 'AnimationPlayer',
  Cube = 'Cube',
  Decal = 'Decal',
}

export interface ComponentInterface {
  type: ComponentType;

  renderNode: RenderNodeInterface | null;

  onChange?: () =>void;

  toDescriptor(): ComponentDescriptor;
}

export type ComponentPropsDescriptor =
  ProbeDescriptor | CameraDescriptor |
  PlayerDescriptor |
  LightPropsDescriptor |
  ParticleSystemPropsDescriptor |
  DecalPropsDescriptor |
  MeshPropsDescriptor |
  ModelPropsDescriptor

export type ComponentDescriptor = {
  sceneObjectId: number,
  type: ComponentType,
  props: ComponentPropsDescriptor,
}

export type ModificationDescriptor = {
  type: ComponentType,
  props?: ComponentPropsDescriptor,
}

export type LightType = 'point' | 'directional' | 'spot';

export type LightPropsDescriptor = {
  lightingMode?: 'Legacy' | 'Physical',
  luminousFlux?: number,
  illuminance?: number,
  sourceRadius?: number,
  useTemperature?: boolean,
  temperatureK?: number,
  lightType?: LightType,
  castShadows?: boolean,
  pointCastShadows?: boolean,
  pointShadowDistance?: number,
  spotRange?: number,
  spotInnerAngle?: number,
  spotOuterAngle?: number,
  spotCastShadows?: boolean,
  color: number[],
  constant: number,
  linear: number,
  quadratic: number,
}

export interface LightPropsInterface {
  lightingMode: 'Legacy' | 'Physical',
  luminousFlux: number,
  illuminance: number,
  sourceRadius: number,
  useTemperature: boolean,
  temperatureK: number,
  lightType: LightType,
  castShadows: boolean,
  pointCastShadows: boolean,
  pointShadowDistance: number,
  spotRange: number,
  spotInnerAngle: number,
  spotOuterAngle: number,
  spotCastShadows: boolean,
  color: number[],
  constant: number,
  linear: number,
  quadratic: number,
}

export interface LightInterface extends ComponentInterface {
  props: LightPropsInterface;
}

export type SceneObjectComponent = ReflectionProbeProps | CameraProps | AnimationPlayer | TransformProps
  | ParticleSystemProps | LightProps | CubeProps | MeshProps

export interface TransformPropsInterface extends PropsBaseInterface {
  static: AuthoredProperty<boolean>;
  enabled: AuthoredProperty<boolean>;
  translate: PSVec3Type;
  rotate: PSVec3Type;
  scale: PSVec3Type;

  applyModifications(descriptor: TransformPropsDescriptor, override: boolean): void;

  toDescriptor(overridesOnly?: boolean): TransformPropsDescriptor | undefined;
}

export type GameObject = {
  items: SceneObjectComponent[],
}

export type GameObjectRecord = {
  id: number,
  name: string,
  object: GameObject,
}

export type GameObject2D = {
  x?: number,
  y?: number,
  width?: number,
  height?: number,
  material?: number,
}

export type GameObject2DRecord = {
  id: number,
  name: string,
  object: GameObject2D,
}

export const isGameObject2DRecord = (r: unknown): r is GameObject2DRecord => (
  (r as GameObject2DRecord).object !== undefined
  && (r as GameObject2DRecord).object.x !== undefined
  && (r as GameObject2DRecord).object.y !== undefined
  && (r as GameObject2DRecord).object.width !== undefined
  && (r as GameObject2DRecord).object.height !== undefined
)

export type ParticleRecord = {
  id: number,
  name: string,
  descriptor: ParticleSystemPropsDescriptor,
}

export interface MaterialManagerInterface {
  refreshMaterial(id: number): void;
  saveItem(materialItem: MaterialItemInterface): Promise<void>
}