import type { MaterialHandle } from '../../Renderer/Materials/MaterialRuntime';
import type { MaterialKey } from '../../Animation/Material';
import { layerPath, modifierChain, placementLayers } from '../../Properties/Inheritance';
import { materialManager } from '../../Renderer/Materials/MaterialManager';
import { computed, createAtom, observable, runInAction } from 'mobx';
import type { PlayerHandle } from '../../Animation/PlayerRuntime';
import type { default as AnimationPlayer, PositionPreview } from '../../Animation/AnimationPlayer';
import RenderNode from '../../Renderer/Drawables/SceneNodes/RenderNode';
import {
  type SceneObjectInterface, type SceneInterface, type SceneItemType,
  type ModificationEntry, type TransformPropsDescriptor,
} from './Types';
import Light from '../../Renderer/Drawables/Light';
import type CubeRuntime from '../../Renderer/CubeRuntime';
import type CubeProps from '../../Renderer/Properties/CubeProps';
import type CameraProps from '../../Renderer/Properties/CameraProps';
import type CameraRuntime from '../../Renderer/CameraRuntime';
import type LightProps from '../../Renderer/Properties/LightProps';
import type { ParticleHandle } from '../../Renderer/ParticleSystem/ParticleRuntime';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import {
  ComponentType,
  type LightPropsInterface, type TransformPropsInterface,
} from '../../Renderer/Types';
import ParticleSystem from '../../Renderer/ParticleSystem/ParticleSystem';
import DrawableComponent from '../../Renderer/Drawables/DrawableComponent';
import Mesh from '../../Renderer/Drawables/Mesh';
import { cube } from '../../Renderer/Drawables/Shapes/cube';
import { litDescriptor } from '../../Renderer/shaders/descriptors/LitDescriptor';
import TransformRuntime from '../../Renderer/TransformRuntime';
import Http from '../../Http/src';
import type ModifierNode from './ModifierNode';

let cubeMesh: Promise<Mesh> | undefined;

export type ParentDescriptor = {
  parentNodeId: number | null,
  modifierNodeId: number | null,
  pathId: number | null,
}

class SceneNode {
  id: number;

  sceneId: number;

  @observable
  accessor children: SceneNode[] = [];

  @observable.ref
  accessor parent: SceneNode | undefined;

  get modifierNodeId(): number | undefined {
    if (this.parent?.modifierNode !== undefined) {
      return this.parent.modifierNode.id
    }

    return this.parent?.modifierNodeId
  }

  get sceneRoot(): SceneNode {
    return modifierChain(this).at(-1)?.node ?? this.scene.root!;
  }

  @observable
  accessor modifierNode: ModifierNode | undefined;

  @computed
  get hasOverrides(): boolean {
    if (this.modifierNode) {
      for (const [, mod] of this.modifierNode.modifications) {
        if (mod.addedNodes.length > 0 || Object.getOwnPropertyNames(mod.sceneObject).length > 0) {
          return true
        }
      }

      return false
    }

    return false
  }

  private _sceneObject: SceneObjectInterface;

  get sceneObject(): SceneObjectInterface {
    return this._sceneObject
  }

  // set nodeObject(object: SceneObjectInterface) {
  //   this._sceneObject = object
  //   object.node = this;

  //   this.transformChanged()
  // }

  renderNode = new RenderNode();
  private readonly liveTransform = new TransformRuntime(this.renderNode);
  private activation?: ReturnType<typeof createAtom>;

  get transformRuntime(): Omit<TransformRuntime, 'setPreview' | 'beginPosePreview' | 'positionDirty'> {
    return this.liveTransform;
  }

  private liveCamera?: CameraRuntime;

  get cameraRuntime(): Omit<CameraRuntime, 'syncAuthored' | 'release'> | undefined {
    return this.liveCamera;
  }

  private light?: Light;

  private particleSystem?: ParticleSystem;

  private livePlayer?: PlayerHandle;

  // Expose only live values to runtime consumers.
  get animationPlayerRuntime(): PlayerHandle | undefined {
    return this.livePlayer;
  }

  get particleRuntime(): ParticleHandle | undefined {
    return this.particleSystem?.runtime;
  }

  get lightRuntime(): LightPropsInterface | undefined {
    return this.light?.runtime;
  }

  resetRuntime() {
    this.transformChanged();
    const camera = this.sceneObject.components[ComponentType.Camera] as CameraProps | undefined;
    if (camera) this.liveCamera?.syncAuthored(camera.settings);
    const light = this.sceneObject.components[ComponentType.Light] as LightProps | undefined;
    if (light) light.runtime.reset(light);
    const cube = this.sceneObject.components[ComponentType.Cube] as CubeProps | undefined;
    cube?.resetRuntime();
    this.liveCube?.material.reset();
    const player = this.sceneObject.components[ComponentType.AnimationPlayer] as AnimationPlayer | undefined;
    player?.resetRuntime();
    const particles = this.sceneObject.components[ComponentType.ParticleSystem] as ParticleSystemProps | undefined;
    particles?.resetRuntime();
    this.particleSystem?.runtime.material.reset();
    this.particleSystem?.resetSimulation();
    for (const child of this.children) child.resetRuntime();
  }

  private cubeBounds?: { revision: number; min: number[]; max: number[] };

  // The built-in cube spans [-0.5, 0.5] on every axis. Project its half extents
  // through the world basis, including shear from non-uniform parent scales.
  get cubeWorldBounds() {
    if (!this.liveCube) return;
    const bounds = this.cubeBounds ??= { revision: -1, min: [0, 0, 0], max: [0, 0, 0] };
    const revision = this.renderNode.worldRevision;
    if (bounds.revision !== revision) {
      const m = this.renderNode.transform;
      for (let i = 0; i < 3; i++) {
        const extent = (Math.abs(m[i]) + Math.abs(m[i + 4]) + Math.abs(m[i + 8])) * 0.5;
        bounds.min[i] = m[i + 12] - extent;
        bounds.max[i] = m[i + 12] + extent;
      }
      bounds.revision = revision;
    }
    return bounds;
  }

  private cubeDrawable?: DrawableComponent;
  private liveCube?: CubeRuntime;
  private materialBinding?: ReturnType<typeof createAtom>;
  private cubeRequest = 0;

  get cubeRuntime(): (Pick<CubeRuntime, 'materialId' | 'castShadows'> & {
    readonly material: MaterialHandle,
  }) | undefined {
    return this.liveCube;
  }

  get lightColorChannels() {
    return this.light?.runtime.colorChannels;
  }

  materialChannels(key: MaterialKey) {
    return key.startsWith('material:Cube:') ? this.liveCube?.material.channels(key)
      : this.particleSystem?.runtime.material.channels(key);
  }

  get animatedMaterials() {
    // Only animation binding discovery observes material replacement.
    if (this.sceneObject.components.Cube || this.sceneObject.components.ParticleSystem) {
      (this.materialBinding ??= createAtom('Material binding')).reportObserved();
    }
    const cubeId = this.liveCube?.materialId;
    const emitter = this.particleSystem?.runtime;
    const emitterId = emitter?.assets.materialId;
    return {
      ...(cubeId && materialManager.animatedValues('Cube', cubeId, this.liveCube?.material)),
      ...(emitterId && materialManager.animatedValues('ParticleSystem', emitterId, emitter.material)),
    };
  }

  scene: SceneInterface;

  @observable
  accessor parentModifierNode: SceneNode | undefined;

  get isModifierRoot(): boolean {
    return this.modifierNode !== undefined
  }

  @observable
  accessor newItemType: SceneItemType | undefined = undefined;

  autosave = true;

  get isAddedNode(): boolean {
    return this.parent !== undefined && this.actualSceneId !== this.parent.sceneId
  }

  get isTopLevel(): boolean {
    return this.actualSceneId === this.scene.root?.sceneId
  }

  constructor(id: number, sceneId: number, object: SceneObjectInterface, scene: SceneInterface) {
    this.id = id;
    this.sceneId = sceneId;

    this._sceneObject = object
    this._sceneObject.node = this;

    this.scene = scene;

    this.syncRenderComponent(ComponentType.Camera);
    this.syncRenderComponent(ComponentType.Light);
    this.syncRenderComponent(ComponentType.ParticleSystem);
    this.syncRenderComponent(ComponentType.Cube);
    this.syncRenderComponent(ComponentType.AnimationPlayer);
    this.transformChanged()
  }

  isAncestor(node: SceneNode): boolean {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let child: SceneNode | undefined = this;
    for (;;) {
      if (child === undefined || child.parent === node) {
        break;
      }

      child = child.parent;
    }

    if (child) {
      return true;
    }

    return false;
  }

  addNode(node: SceneNode) {
    runInAction(() => {
      if (node.parent) node.parent.children = node.parent.children.filter(child => child !== node);
      this.children = [...this.children, node];
      node.parent = this;
      this.renderNode.addNode(node.renderNode);
    });
  }

  removeNode(node: SceneNode) {
    if (node.parent !== this) return;
    runInAction(() => {
      this.children = this.children.filter(child => child !== node);
      node.parent = undefined;
      this.renderNode.removeNode(node.renderNode);
    });
  }

  get actualNodeId(): number {
    // If there is a tree ID associated with this node but the parent
    // does not have the same associate then we must be at the root
    // of a tree. Therefore, update the node with the tree id instead the node with id.
    if (this.modifierNode !== undefined) {
      return this.modifierNode.id;
    }

    return this.id
  }

  get actualSceneId(): number {
    // If there is a tree ID associated with this node but the parent
    // does not have the same associate then we must be at the root
    // of a tree. Therefore, update the node with the tree id instead the node with id.
    if (this.modifierNode !== undefined) {
      return this.modifierNode.sceneId;
    }

    return this.sceneId
  }

  getPathId(modifierNode: ModifierNode) {
    return layerPath(this, modifierNode);
  }

  getTopLevelModifierNode(): SceneNode | undefined {
    return modifierChain(this)[0]?.node;
  }

  getParentDescriptor(): { descriptor: ParentDescriptor, modifierNode: SceneNode | undefined } {
    const owner = placementLayers(this).at(-1);
    return {
      descriptor: {
        parentNodeId: owner ? null : this.id,
        modifierNodeId: owner?.entry.modifier.id ?? null,
        pathId: owner?.pathId ?? null,
      },
      modifierNode: owner?.entry.node,
    };
  }

  async reparent(newParent: SceneNode, referenceHistory?: string) {
    if (!this.isTopLevel) {
      throw new Error('Cannot move nodes not at top level')
    }

    if (this.parent === undefined) {
      throw new Error('Cannot reparent root nodes')
    }

    if (newParent === this.parent) {
      return;
    }
    if (newParent === this || newParent.isAncestor(this)) {
      throw new Error('The move would create a cycle in the scene.');
    }

    const { descriptor: previousParent } = this.parent.getParentDescriptor()
    const { descriptor: parent, modifierNode: newModifierNode } = newParent.getParentDescriptor()
    if (previousParent.parentNodeId === parent.parentNodeId
      && previousParent.modifierNodeId === parent.modifierNodeId && previousParent.pathId === parent.pathId) {
      throw new Error('The two parents have the same stored attachment path.');
    }

    const payload = {
      previousParent,
      referenceHistory,
      ...parent,
    }

    const sceneId = this.actualSceneId;
    const nodeId = this.actualNodeId;
    type Changes = (ModificationEntry & { sceneId: number, nodeId: number })[];
    const response = await Http.patch<unknown, Changes | { modifications: Changes, referenceHistory: string }>(
      `/api/tree-nodes/${sceneId}/${nodeId}`,
      payload,
    )

    if (!response.ok) {
      throw new Error(response.status === 409
        ? 'The scene hierarchy changed. Reload the scene and try again.'
        : 'The server rejected the scene move.');
    }

    const body = await response.body()
    runInAction(() => {
      this.scene.updateCachedParent(sceneId, nodeId, previousParent.parentNodeId, parent.parentNodeId);
      this.scene.processModifications(Array.isArray(body) ? body : body.modifications)
      this.parentModifierNode = newModifierNode
      newParent.addNode(this);
    })
    return { sceneId, nodeId, before: previousParent, after: parent,
      referenceHistory: Array.isArray(body) ? undefined : body.referenceHistory };
  }

  async applyConnectionOverride(parentWrapperId?: number): Promise<void> {
    if (this.parent) {
      const response = await Http.patch<unknown, void>(`/api/tree-nodes/${this.actualSceneId}/${this.actualNodeId}`, {
        parentNodeId: this.parent.id,
        parentWrapperId: parentWrapperId ?? null,
      })

      if (response.ok) {
        // const body = await response.body()

        // const parentNodeInfo = this.scene.nodeMaps.get(this.parent.id)
        // const nodeInfo = this.scene.nodeMaps.get(this.id)

        // if (parentNodeInfo && nodeInfo) {
        //   for (const [wrapperId, treeNode] of parentNodeInfo.treeNodes) {
        //     if (wrapperId !== this.parent.modifierNodeId && this.parent !== treeNode) {
        //       this.scene.createNode(
        //         this.id,
        //         this.sceneId,
        //         undefined, // nodeInfo,
        //         this.modifierNode,
        //         this.parentModifierNode,
        //         treeNode,
        //       )
        //     }
        //   }
        // }
      }
    }
  }

  syncRenderComponent(type: ComponentType) {
    if (type === ComponentType.Transform) return this.transformChanged();
    if (type === ComponentType.AnimationPlayer) {
      this.livePlayer = (this.sceneObject.components[type] as AnimationPlayer | undefined)?.runtime;
      return;
    }
    if (type === ComponentType.Camera) {
      const props = this.sceneObject.components[type] as CameraProps | undefined;
      const next = props?.bind(this.renderNode);
      if (next !== this.liveCamera) this.liveCamera?.release();
      this.liveCamera = next;
      return;
    }
    if (type === ComponentType.Light) {
      const props = this.sceneObject.components[type] as LightProps | undefined;
      if (this.light?.runtime === props?.runtime) return;
      if (this.light) {
        this.light.setPreview();
        this.renderNode.removeComponent(this.light);
        this.light = undefined;
      }
      if (props) {
        this.light = new Light(props.runtime);
        this.renderNode.addComponent(this.light);
      }
      return;
    }

    if (type === ComponentType.Cube) {
      this.syncCube();
      return;
    }
    if (type !== ComponentType.ParticleSystem) {
      return;
    }
    const props = this.sceneObject.components[type] as ParticleSystemProps | undefined;
    const next = props?.emissions.runtime;
    if (this.particleSystem?.runtime === next) return;
    this.releaseEmitter();
    this.particleSystem = undefined;
    if (next) {
      this.particleSystem = new ParticleSystem(next);
      next.material.resolve = () => materialManager.resolveParameters(next.assets.materialId, next.material);
      next.onMaterialChange = () => this.materialBinding?.reportChanged();
      this.renderNode.addComponent(this.particleSystem);
    }
    this.materialBinding?.reportChanged();
  }

  private releaseEmitter() {
    const system = this.particleSystem;
    if (!system?.renderNode) return;
    system.preview = undefined;
    system.runtime.material.clear();
    system.runtime.material.resolve = undefined;
    system.runtime.onMaterialChange = undefined;
    // Attached emitters are detached by SceneGraph.componentRemoved.
    if (!this.renderNode.sceneGraph) system.detachEmitter();
    this.renderNode.removeComponent(system);
  }

  private releaseCube() {
    if (!this.liveCube) return;
    this.liveCube.material.clear();
    this.liveCube.material.resolve = undefined;
    this.liveCube.onMaterialChange = undefined;
    this.liveCube.bindDrawable(undefined);
    if (this.cubeDrawable) {
      this.renderNode.removeComponent(this.cubeDrawable);
      this.cubeDrawable = undefined;
    }
  }

  private syncCube() {
    const props = this.sceneObject.components[ComponentType.Cube] as CubeProps | undefined;
    const runtime = props?.runtime;
    if (this.liveCube === runtime) return;
    this.releaseCube();
    this.liveCube = runtime;
    if (runtime) {
      runtime.material.resolve = () => materialManager.resolveParameters(runtime.materialId, runtime.material);
      runtime.onMaterialChange = () => this.refreshCubeMaterial();
    }
    this.refreshCubeMaterial();
  }

  private refreshCubeMaterial() {
    const request = ++this.cubeRequest;
    const runtime = this.liveCube;
    if (this.cubeDrawable) {
      runtime?.bindDrawable(undefined);
      this.renderNode.removeComponent(this.cubeDrawable);
      this.cubeDrawable = undefined;
    }
    this.materialBinding?.reportChanged();
    if (!runtime) return;
    const materialId = runtime.materialId;
    cubeMesh ??= Mesh.create(cube(), 0).catch((error: unknown) => {
      cubeMesh = undefined;
      throw error;
    });
    void cubeMesh.then(async mesh => {
      if (request !== this.cubeRequest) return;
      const drawable = await (materialId
        ? DrawableComponent.create(mesh.separateBatch(), materialId)
        : DrawableComponent.create(mesh, { shaderDescriptor: litDescriptor }));
      if (request !== this.cubeRequest) return;
      runtime.bindDrawable(drawable);
      drawable.enabled = this.positionPreview?.components?.cubeEnabled?.[0] !== 0;
      drawable.materialRuntime = runtime.material;
      const preview = this.positionPreview;
      runtime.material.setPose(preview?.components, preview?.materialMasks, preview?.pinnedMaterials);
      this.cubeDrawable = drawable;
      this.renderNode.addComponent(drawable);
    }).catch(() => {
      if (request === this.cubeRequest) {
        runInAction(() => { this.scene.treeError = 'Could not render the cube. Reopen the scene to retry.'; });
      }
    });
  }

  // Only permanent removal tears down bindings. Reparenting within a graph
  // keeps the same handles, command timeline and in-flight requests.
  releaseBindings() {
    this.liveCamera?.release();
    this.liveCamera = undefined;
    this.cubeRequest++;
    this.setPositionPreview();
    const player = this.sceneObject.components.AnimationPlayer as AnimationPlayer | undefined;
    player?.runtime.bind();
    this.releaseCube();
    this.releaseEmitter();
  }

  detachSelf() {
    this.parent?.removeNode(this);
  }

  get canDelete(): boolean {
    return this.isTopLevel && this.parent !== undefined;
  }

  delete() {
    return this.scene.deleteNode(this);
  }

  async onChange() {
    if (this.autosave) {
      // await sceneManager.update(this);
    }
  }

  get enabledProperty() {
    const transform = this.sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
    return transform?.enabled;
  }

  get active(): boolean {
    if (!this.activation) {
      const atom = this.activation = createAtom('Node enabled');
      this.renderNode.onEnabledChange = () => atom.reportChanged();
    }
    this.activation.reportObserved();
    return this.renderNode.enabled && (this.parent?.active ?? true);
  }

  beginPosePreview() {
    return this.liveTransform.beginPosePreview();
  }

  positionPreview?: PositionPreview;

  setPositionPreview(preview?: PositionPreview) {
    this.positionPreview = preview;
    const values = preview?.components;
    this.liveTransform.setPreview(preview);
    this.light?.setPreview(values, preview?.colorMask);
    if (this.particleSystem) {
      this.particleSystem.preview = values;
      this.particleSystem.runtime.material.setPose(values, preview?.materialMasks, preview?.pinnedMaterials);
    }
    this.liveCube?.material.setPose(values, preview?.materialMasks, preview?.pinnedMaterials);
    if (this.cubeDrawable) {
      this.cubeDrawable.enabled = values?.cubeEnabled?.[0] !== 0;
    }
  }

  // Editor synchronization is sparse so an unrelated edit never resets a live channel.
  transformChanged(patch?: TransformPropsDescriptor) {
    const props = this.sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
    const live = this.liveTransform;
    if (!patch || patch.enabled !== undefined) live.enabled = props?.enabled.get() ?? true;
    if (!patch || patch.translate) {
      const v = props?.translate.get();
      live.setPosition(v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? 0);
    }
    if (!patch || patch.rotate) {
      const v = props?.rotate.get();
      live.setRotation(v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? 0);
    }
    if (!patch || patch.scale) {
      const v = props?.scale.get();
      live.setScale(v?.[0] ?? 1, v?.[1] ?? 1, v?.[2] ?? 1);
    }
  }

  changeName(name: string) {
    void this.scene.renameNode(this, name);
  }

  cancelNewItem() {
    runInAction(() => {
      this.newItemType = undefined;
    })
  }

  @computed
  get connectionOverrides(): SceneNode[] {
    const connections: SceneNode[] = [];

    if (this.isModifierRoot) {
      let stack: SceneNode[] = [this];

      while (stack.length > 0) {
        const node = stack[0];
        stack = stack.slice(1)

        for (const child of node.children) {
          if (child.isTopLevel && child.parentModifierNode !== undefined) {
            connections.push(child)
          }

          stack.push(child)
        }
      }
    }

    return connections;
  }
}

export default SceneNode;
