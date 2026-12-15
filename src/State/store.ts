import React from 'react';
import Modeler from './Modeler';
import type {
  ModelItemInterface} from './types';
import type { SceneInterface } from '../Scene/Types/Types';
import { isGameObject } from '../Scene/Types/Types';
import { observable, reaction, runInAction } from 'mobx';
import Renderer from '../Renderer/Renderer';
import type { ProjectItemInterface, ProjectItemLike } from '../Project/Types/types';
import { isSceneItem, isShaderItem, ProjectItemType } from '../Project/Types/types';
import {
  ComponentType,
} from '../Renderer/Types';
import { shaderGraphRenderer } from '../Main';
import Project from '../Project/Types/Project';
import type { StoreInterface } from './StoreInterface';
import { type GraphInterface } from './GraphInterface';
import { modelManager } from '../Renderer/Models/ModelManager';
import ModelItem from '../Renderer/Models/ModelItem';
import UndoQueue from './UndoQueue';
import Http from '../Http/src';
import type { ProjectInterface } from '../Project/Types/types';
import confirmSceneDiscard from './confirmSceneDiscard';

type SceneDeparture = {
  scene: SceneInterface | undefined,
  pending: Promise<void> | undefined,
  discard: boolean,
};

class Store implements StoreInterface {
  @observable
  accessor graph: GraphInterface | null = null

  private dragObject: unknown | null = null;

  previewModeler: Modeler;

  mainViewModeler: Modeler;

  @observable
  accessor models: ModelItemInterface[] = [];

  mainView: Renderer;

  shaderPreview: Renderer;

  @observable
  accessor project: Project;

  @observable
  accessor scene: SceneInterface | undefined;

  private activeSceneItem?: ProjectItemInterface<SceneInterface>;
  private activeShaderItem?: ProjectItemInterface<GraphInterface>;

  @observable
  accessor projectLoading = false;

  @observable
  accessor projectError: string | null = null;

  private projectRequest = 0;
  private itemRequest = 0;

  undoQueue: UndoQueue;

  // projectItems = new Folder(-1, '', null, this)

  draggingItem: ProjectItemLike | null = null;

  private constructor(mainRenderer: Renderer, previewRenderer: Renderer) {
    this.project = new Project();
    this.mainView = mainRenderer;
    this.shaderPreview = previewRenderer;

    this.undoQueue = new UndoQueue;

    this.mainViewModeler = new Modeler(this.mainView);
    this.previewModeler = new Modeler(previewRenderer);

    // Restore camera settings from local storage
    const cameraSettings = localStorage.getItem('camera');
    if (cameraSettings) {
      runInAction(() => {
        this.mainView.camera.offset = JSON.parse(cameraSettings)?.offset ?? this.mainView.camera.offset
        this.mainView.camera.rotateX = JSON.parse(cameraSettings)?.rotateX ?? this.mainView.camera.rotateX
        this.mainView.camera.finalRotateY = JSON.parse(cameraSettings)?.finalRotateY
          ?? this.mainView.camera.finalRotateY
      })
    }

    reaction(
      () => ({
        offset: this.mainView.camera.offset,
        rotateX: this.mainView.camera.rotateX,
        finalRotateY: this.mainView.camera.finalRotateY,
      }),
      () => {
        localStorage.setItem('camera', JSON.stringify({
          offset: this.mainView.camera.offset,
          rotateX: this.mainView.camera.rotateX,
          finalRotateY: this.mainView.camera.finalRotateY,
        }))
      },
    )
  }

  static async create() {
    const mainRenderer = await Renderer.create();
    const previewRenderer = await Renderer.create(false);

    const store = new Store(mainRenderer, previewRenderer);
    const rememberedId = Number(localStorage.getItem('projectId') ?? '1');
    void store.openProject(Number.isSafeInteger(rememberedId) && rememberedId > 0 ? rememberedId : 1);
    return store;
  }

  openProject(projectId: number) {
    return this.switchProject(() => Promise.resolve(projectId));
  }

  createProject() {
    return this.switchProject(async () => {
      const response = await Http.post<void, { id: number }>('/api/projects');
      if (!response.ok) {
        throw new Error('Could not create the project.');
      }
      return (await response.body()).id;
    }, true);
  }

  cancelProjectSwitch() {
    this.projectRequest++;
    runInAction(() => { this.projectLoading = false });
  }

  clearProjectError() {
    runInAction(() => { this.projectError = null });
  }

  private async approveSceneDeparture(
    isCurrent: () => boolean,
    approved?: SceneDeparture,
  ): Promise<SceneDeparture | null> {
    while (isCurrent()) {
      const scene = this.scene;
      const pending = scene?.pendingSaves;
      await pending;
      if (!isCurrent()) {
        return null;
      }

      if (scene === this.scene && pending === scene?.pendingSaves) {
        const discard = scene?.hasUnsavedEdits ?? false;
        if (discard && (approved?.scene !== scene || approved?.pending !== pending) && !confirmSceneDiscard()) {
          return null;
        }
        return { scene, pending, discard };
      }
    }
    return null;
  }

  private leaveScene(discard: boolean) {
    this.scene?.removeScene();
    if (discard && this.activeSceneItem && this.activeSceneItem.item === this.scene) {
      this.activeSceneItem.item = null;
    }
    this.activeSceneItem = undefined;
  }

  private async switchProject(getProjectId: () => Promise<number>, confirmBeforeCreate = false): Promise<boolean> {
    const request = ++this.projectRequest;
    const isCurrent = () => request === this.projectRequest;
    runInAction(() => {
      this.projectLoading = true;
      this.projectError = null;
    });

    try {
      if (!await this.project.clips.canLeave() || !isCurrent()) return false;
      const approved = confirmBeforeCreate ? await this.approveSceneDeparture(isCurrent) : undefined;
      if (approved === null) {
        return false;
      }

      const id = await getProjectId();
      if (request !== this.projectRequest) {
        return false;
      }
      const next = new Project();
      await next.open(id);
      const departure = await this.approveSceneDeparture(isCurrent, approved);
      if (!departure || !isCurrent()) {
        return false;
      }

      runInAction(() => {
        localStorage.setItem('projectId', String(id));
        this.leaveScene(departure.discard);
        this.scene = undefined;
        this.graph?.clearPreviewOutputs();
        this.graph = null;
        this.activeShaderItem = undefined;
        this.project = next;
        this.projectError = null;
        this.draggingItem = null;
        this.dragObject = null;
        this.undoQueue.queue = [];
      });
      return true;
    } catch (error) {
      if (request === this.projectRequest) {
        runInAction(() => {
          this.projectError = error instanceof Error ? error.message : 'Could not open the project.';
        });
      }
      return false;
    } finally {
      if (request === this.projectRequest) {
        runInAction(() => { this.projectLoading = false });
      }
    }
  }

  setDragObject(object: unknown | null) {
    this.dragObject = object;
  }

  getDragObject(): unknown | null {
    return this.dragObject;
  }

  async selectItem(item: ProjectItemLike | null, project: ProjectInterface = this.project) {
    if (project !== this.project) {
      return;
    }

    if (
      this.project.selectedItem?.type === ProjectItemType.SceneObject
      && isGameObject(this.project.selectedItem.item)
    ) {
      for (const type in this.project.selectedItem.item.components) {
        // const component = this.project.selectedItem.item.components[type]

        if (type === ComponentType.ParticleSystem) {
          // const particleEntry = item.item as ParticleItem;
          // const particleSystem = await particleSystemManager.getParticleSystem(particleEntry.id)
          // if (particleSystem?.sceneNode) {
          //   this.mainView.removeSceneNode(particleSystem?.sceneNode)
          // }
        }
        else if (type === ComponentType.Mesh) {
          // const modelItem = this.project.getItemByItemId((item.item as ModelItem).id, 'model');

          // if (modelItem) {
          //   const model = await this.getModel(modelItem)

          //   if (model) {
          //     this.mainViewModeler.renderer.removeSceneNode(model)
          //   }
          // }
        }
        else if (type === ComponentType.Decal) { /* empty */ }
      }
    }

    runInAction(() => {
      if (item && this.scene) {
        this.scene.selectedNode = null;
      }

      this.project.selectedItem = item;
    })

    try {
      await item?.getItem();
    } catch {
      if (project === this.project && project.selectedItem === item && !this.projectLoading) {
        runInAction(() => { this.projectError = 'Could not load the selected project item.' });
      }
    }
  }

  async openItem(item: ProjectItemLike, project: ProjectInterface = this.project) {
    if (project === this.project && item.type === ProjectItemType.AnimationClip && item.itemId !== null) {
      this.itemRequest++;
      this.project.clips.open(item.itemId);
      return;
    }
    if (project !== this.project || (!isSceneItem(item) && !isShaderItem(item))) {
      return;
    }

    const request = ++this.itemRequest;
    try {
      if (isSceneItem(item)) {
        const scene = await item.getItem();
        const isCurrent = () => project === this.project && request === this.itemRequest;
        if (scene && isCurrent()) {
          if (this.scene === scene) {
            scene.renderScene();
            return;
          }

          const departure = await this.approveSceneDeparture(isCurrent);
          if (departure && isCurrent()) {
            runInAction(() => {
              this.leaveScene(departure.discard);
              this.scene = scene;
              this.activeSceneItem = item;
              scene.renderScene();
            });
          }
        }
      } else if (isShaderItem(item)) {
        const shader = await item.getItem();
        if (shader && project === this.project && request === this.itemRequest) {
          runInAction(() => {
            shaderGraphRenderer.setTranslation(0, 0);
            if (this.graph !== shader) {
              this.graph?.clearPreviewOutputs();
              shader.clearPreviewOutputs();
            }
            this.graph = shader;
            this.activeShaderItem = item;
          });
        }
      }
    } catch {
      if (project === this.project && request === this.itemRequest) {
        runInAction(() => { this.projectError = 'Could not open the project item.' });
      }
    }
  }

  closeShader(graph: GraphInterface, discard: boolean) {
    if (graph !== this.graph) {
      return;
    }

    this.itemRequest++;
    runInAction(() => {
      if (discard && this.activeShaderItem?.item === graph) {
        this.activeShaderItem.item = null;
      }
      this.activeShaderItem = undefined;
      this.graph = null;
      graph.clearPreviewOutputs();
      graph.setPreviewChannel('composited');
    });
  }

  async getModel(item: ProjectItemInterface<ModelItemInterface>) {
    let model: ModelItemInterface | null = await item.getItem();

    if (!model && item.itemId) {
      const m = await modelManager.getModel(item.itemId) ?? null;

      if (m) {
        item.item = new ModelItem(m)

        model = item.item
      }
    }

    return model?.model
  }
}

const store = await Store.create();
const StoreContext = React.createContext(store);

const useStores = (): Store => (
  React.useContext(StoreContext)
);

export { StoreContext, store, useStores };
