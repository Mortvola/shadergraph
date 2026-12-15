import { materialManager } from '../../Renderer/Materials/MaterialManager';
import { computed, observable, runInAction } from 'mobx';
import type { PositionPreview } from '../../Animation/AnimationPlayer';
import RenderNode from '../../Renderer/Drawables/SceneNodes/RenderNode';
import {
  type SceneObjectInterface, type SceneInterface, type SceneItemType,
  type ModificationEntry,
} from './Types';
import Light from '../../Renderer/Drawables/Light';
import type CubeProps from '../../Renderer/Properties/CubeProps';
import type LightProps from '../../Renderer/Properties/LightProps';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import {
  ComponentType,
  type TransformPropsInterface,
} from '../../Renderer/Types';
import ParticleSystem from '../../Renderer/ParticleSystem/ParticleSystem';
import DrawableComponent from '../../Renderer/Drawables/DrawableComponent';
import Mesh from '../../Renderer/Drawables/Mesh';
import { cube } from '../../Renderer/Drawables/Shapes/cube';
import { litDescriptor } from '../../Renderer/shaders/descriptors/LitDescriptor';
import { vec3 } from 'wgpu-matrix';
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
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let node: SceneNode | undefined = this;
    let root: SceneNode = this.scene.root!

    while (node) {
      if (node.modifierNode) {
        root = node
        break;
      }

      node = node.parentModifierNode?.parent ?? node.parent
    }

    return root;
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

  private light?: Light;

  private particleSystem?: ParticleSystem;

  // Expose only live values to runtime consumers.
  get particleRuntime(): Pick<ParticleSystem['runtime'], 'emissionRate'> | undefined {
    return this.particleSystem?.runtime;
  }

  resetRuntime() {
    this.particleSystem?.resetRuntime();
    for (const child of this.children) child.resetRuntime();
  }

  private cubeDrawable?: DrawableComponent;
  private cubeMaterialId?: number;
  private cubeRequest = 0;

  get animatedMaterials() {
    const cube = this.sceneObject.components.Cube as CubeProps | undefined;
    const particles = this.sceneObject.components.ParticleSystem as ParticleSystemProps | undefined;
    const cubeId = cube?.materialId?.get();
    const emitterId = particles?.renderer?.materialId.get();
    return {
      ...(cubeId && materialManager.animatedValues('Cube', cubeId)),
      ...(emitterId && materialManager.animatedValues('ParticleSystem', emitterId)),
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

    this.syncRenderComponent(ComponentType.Light);
    this.syncRenderComponent(ComponentType.ParticleSystem);
    this.syncRenderComponent(ComponentType.Cube);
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
      node.detachSelf()

      this.children = [
        ...this.children,
        node,
      ];

      node.parent = this;
      this.renderNode.addNode(node.renderNode)

      // this.onChange();
    })
  }

  removeNode(node: SceneNode) {
    const index = this.children.findIndex((o) => o === node)

    if (index !== -1) {
      runInAction(() => {
        this.children = [
          ...this.children.slice(0, index),
          ...this.children.slice(index + 1),
        ]

        this.renderNode.removeNode(node.renderNode)

        // this.onChange();
      })
    }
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
    let id = 0

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let node: SceneNode | undefined = this

    while (node !== undefined) {
      if (node.modifierNode?.id === modifierNode.id) {
        break;
      }

      if (node.modifierNode !== undefined) {
        id ^= node.modifierNode.id
      }

      node = node.parentModifierNode?.parent ?? node.parent
    }

    return id ^ this.id
  }

  getTopLevelModifierNode(): SceneNode | undefined {
    let modifierNode: SceneNode | undefined

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let node: SceneNode | undefined = this;

    for (;;) {
      if (node === undefined) {
        break;
      }

      if (node.modifierNode !== undefined) {
        modifierNode = node
      }

      // If we have reached an added node then break
      // out of the loop.
      node = node.parentModifierNode?.parent ?? node.parent
    }

    return modifierNode
  }

  getParentDescriptor(): { descriptor: ParentDescriptor, modifierNode: SceneNode | undefined } {
    let descriptor: ParentDescriptor = {
      parentNodeId: this.id,
      modifierNodeId: null,
      pathId: null,
    }

    let newPath: number

    const node = this.getTopLevelModifierNode()
    if (node) {
      if (node.modifierNode === undefined) {
        throw new Error('node.modifierNOde is not set')
      }

      newPath = this.getPathId(node.modifierNode)

      descriptor = {
        parentNodeId: null,
        modifierNodeId: node.modifierNode?.id ?? null,
        pathId: newPath,
      }
    }

    return { descriptor, modifierNode: node };
  }

  async reparent(newParent: SceneNode) {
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
      ...parent,
    }

    const sceneId = this.actualSceneId;
    const nodeId = this.actualNodeId;
    const response = await Http.patch<unknown, (ModificationEntry & { sceneId: number, nodeId: number })[]>(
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
      this.scene.processModifications(body)
      this.parentModifierNode = newModifierNode
      newParent.addNode(this);
    })
    return { sceneId, nodeId, before: previousParent, after: parent };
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
    if (type === ComponentType.Light) {
      const props = this.sceneObject.components[type] as LightProps | undefined;
      if (props && !this.light) {
        this.light = new Light(props);
        this.renderNode.addComponent(this.light);
      } else if (!props && this.light) {
        this.renderNode.removeComponent(this.light);
        this.light = undefined;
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
    if (props && !this.particleSystem) {
      this.particleSystem = new ParticleSystem(props);
      this.renderNode.addComponent(this.particleSystem);
    } else if (!props && this.particleSystem) {
      this.renderNode.removeComponent(this.particleSystem);
      this.particleSystem.detachEmitter();
      this.particleSystem = undefined;
    }
  }

  private syncCube() {
    const props = this.sceneObject.components[ComponentType.Cube] as CubeProps | undefined;
    const materialId = props?.materialId?.get();
    if (!props || materialId !== this.cubeMaterialId) {
      this.cubeRequest++;
      this.cubeMaterialId = materialId;
      if (this.cubeDrawable) {
        this.renderNode.removeComponent(this.cubeDrawable);
        this.cubeDrawable = undefined;
      }
      if (!props) return;
    }
    if (this.cubeDrawable) {
      this.cubeDrawable.castShadows = props.castShadows.get();
      return;
    }

    cubeMesh ??= Mesh.create(cube(), 0).catch((error: unknown) => {
      cubeMesh = undefined;
      throw error;
    });
    const request = ++this.cubeRequest;
    void cubeMesh.then(mesh => materialId
      ? DrawableComponent.create(mesh.separateBatch(), materialId)
      : DrawableComponent.create(mesh, { shaderDescriptor: litDescriptor }))
      .then((drawable) => {
        if (request === this.cubeRequest && this.sceneObject.components[ComponentType.Cube] === props) {
          drawable.castShadows = props.castShadows.get();
          drawable.enabled = this.positionPreview?.components?.cubeEnabled?.[0] !== 0;
          drawable.materialPose = this.positionPreview?.components;
          this.cubeDrawable = drawable;
          this.renderNode.addComponent(drawable);
        }
      })
      .catch(() => {
        if (request === this.cubeRequest && this.sceneObject.components[ComponentType.Cube] === props) {
          runInAction(() => { this.scene.treeError = 'Could not render the cube. Reopen the scene to retry.'; });
        }
      });
  }

  detachSelf() {
    if (this.parent) {
      this.parent.removeNode(this);
      this.parent = undefined;
    }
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
    return (this.previewEnabled ?? this.enabledProperty?.get() ?? true) && (this.parent?.active ?? true);
  }

  // This overlay is local to one expanded instance. It bypasses observable
  // transform setters, which record history and persist scene or prefab edits.
  @observable
  private accessor previewEnabled: boolean | undefined;

  positionPreview?: PositionPreview;

  setPositionPreview(preview?: PositionPreview) {
    this.positionPreview = preview;
    const values = preview?.components;
    const enabled = values?.enabled?.[0];
    const active = enabled === undefined ? undefined : !!enabled;
    if (active !== this.previewEnabled) runInAction(() => { this.previewEnabled = active; });
    this.light?.setPreview(values);
    if (this.particleSystem) this.particleSystem.preview = values;
    if (this.cubeDrawable) {
      this.cubeDrawable.enabled = values?.cubeEnabled?.[0] !== 0;
      this.cubeDrawable.materialPose = values;
    }
    this.transformChanged();
  }

  transformChanged() {
    const transform = this.sceneObject.components[ComponentType.Transform] as TransformPropsInterface

    this.renderNode.enabled = this.previewEnabled ?? transform?.enabled?.get() ?? true;
    if (transform) {
      vec3.copy(this.positionPreview?.position ?? transform.translate.get(), this.renderNode.translate)
      const rotation = this.positionPreview?.rotation ?? transform.rotate.get()
      this.renderNode.setFromAngles(rotation[0], rotation[1], rotation[2])
      vec3.copy(this.positionPreview?.scale ?? transform.scale.get(), this.renderNode.scale)
    }
  }

  changeName(name: string) {
    if (this.isTopLevel && !this.parentModifierNode && !this.getTopLevelModifierNode()) {
      void this.scene.renameNode(this, name);
      return;
    }
    runInAction(() => {
      this.sceneObject.name.set(name, !(this.isTopLevel && this.modifierNode === undefined))
    })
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
