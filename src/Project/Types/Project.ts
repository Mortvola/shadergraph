import { observable, runInAction } from 'mobx';
import { standardPbr, standardPbrDefaults } from '../../Renderer/shaders/descriptors/StandardPbr';
import { materialManager } from '../../Renderer/Materials/MaterialManager';
import Http from '../../Http/src';
import type { GameObject2DInterface } from '../../State/types';
import { createClip, type Clip } from '../../Animation/Clip';
import ClipLibrary from '../../AnimationEditor/ClipLibrary';
import type { ClipRecord } from '../../AnimationEditor/ClipDocument';
import ClipProjectItem from './ClipProjectItem';
import Folder from './Folder';
import ProjectItem from './ProjectItem';
import type { FolderInterface, ProjectInterface, ProjectItemLike} from './types';
import { ProjectItemType, isFolder } from './types';
import type { ParticleSystemInterface } from '../../Renderer/Types';
import SceneProjectItem from './SceneProjectItem';
import ShaderProjectItem from './ShaderProjectItem';
import MaterialProjectItem from './MaterialProjectItem';
import { radianceLimits, validateRadiance } from '../../Environment/Radiance';
import EnvironmentProjectItem from './EnvironmentProjectItem';
import TextureProjectItem from './TextureProjectItem';
import type { ProjectItemRecord } from '../../State/ProjectItemRecord';
import type SceneNode from '../../Scene/Types/SceneNode';
import type { SceneInterface } from '../../Scene/Types/Types';
import SceneObjectProjectItem from './SceneObjectProjectItem';
import ModelProjectItem from './ModelProjectItem';
import { defaultPointShadowSlotCount, type PointShadowSlotCount } from '../../Renderer/PointShadowSettings';

class Project implements ProjectInterface {
  @observable
  accessor projectItems: Folder | null = null

  @observable
  accessor selectedItem: ProjectItemLike | null = null;

  private id?: number;
  get projectId() { return this.id; }
  readonly clips = new ClipLibrary();

  async prepareCleanup(active?: SceneInterface) {
    const scenes = new Set<SceneInterface>();
    if (active) scenes.add(active);
    for (const item of this.getAllItemsOfType(ProjectItemType.Scene)) {
      if (item instanceof SceneProjectItem && item.item) scenes.add(item.item);
    }
    await Folder.waitForMoves(this);
    await Promise.all([...scenes].map(scene => scene.pendingSaves));
    await Promise.all(this.clips.documents.map(doc => doc.flush()));
    await materialManager.waitForAssetCleanup();
    await Http.waitForWrites();
    if (this.clips.dirty || this.clips.loading || this.clips.loadError) {
      throw new Error('Resolve pending or failed animation edits before cleanup.');
    }
    for (const scene of scenes) {
      if (scene.saveErrors.size || scene.probeEditPending || scene.sceneHistoryPending) {
        throw new Error('Finish scene edits and resolve save errors before cleanup.');
      }
    }
  }

  forgetDeletedAssets(keys: string[]) {
    const removed = new Set(keys);
    runInAction(() => {
      const visit = (folder: FolderInterface) => {
        const remaining = folder.items.filter(item => {
          if (isFolder(item)) visit(item);
          else if (removed.has(item.type + ':' + item.itemId)) {
            if (this.selectedItem === item) this.selectedItem = null;
            item.parent = null;
            return false;
          }
          return true;
        });
        if (remaining.length !== folder.items.length) folder.items = remaining;
      };
      if (this.projectItems) visit(this.projectItems);
      for (const doc of this.clips.documents) {
        if (removed.has('animation-clip:' + doc.id)) this.clips.remove(doc.id);
      }
    });
  }

  async loadClips() {
    if (this.id !== undefined) await this.clips.load(this.id);
  }

  async createAnimation(name: string, descriptor: Clip, folder = this.getNewItemParent()) {
    if (!this.id) throw new Error('Open a project before creating a clip.');
    const response = await Http.post<unknown, { item: ProjectItemRecord, clip: ClipRecord }>('/api/animation-clips', {
      name, descriptor, parentId: folder.id, projectId: this.id,
    });
    if (!response.ok) throw new Error(await response.errorMessage('Could not create animation clip.'));
    const { item, clip } = await response.body();
    this.clips.register(clip, item.name);
    const entry = this.constructProjectItem(item, folder);
    folder.addItem(entry);
    return entry;
  }

  @observable
  accessor pointShadowSlots: PointShadowSlotCount = defaultPointShadowSlotCount;

  async open(projectId: number) {
    const response = await Http.get<{
      id: number; name: string; rootFolder: number; pointShadowSlots?: PointShadowSlotCount;
    }>(`/api/projects/${projectId}`);

    if (!response.ok) {
      throw new Error('Could not load the project.');
    }

    const body = await response.body();
    const root = new Folder(body.rootFolder, body.name, null, this);
    await Promise.all([this.loadFolder(root), this.clips.load(body.id)]);
    runInAction(() => {
      this.id = body.id;
      this.pointShadowSlots = body.pointShadowSlots === 4 ? 4 : defaultPointShadowSlotCount;
      this.projectItems = root;
    });
  }

  releaseScenes(active?: SceneInterface) {
    for (const item of this.getAllItemsOfType(ProjectItemType.Scene)) {
      if (item instanceof SceneProjectItem) {
        if (item.item === active) active = undefined;
        item.dispose();
      }
    }
    // The active scene may already have left the project tree.
    active?.dispose();
  }

  async savePointShadowSlots(slots: PointShadowSlotCount) {
    if (this.id === undefined) throw new Error('Open a project before editing its settings.');

    const response = await Http.patch<{ pointShadowSlots: PointShadowSlotCount }, void>(
      `/api/projects/${this.id}`, { pointShadowSlots: slots },
    );
    if (!response.ok) {
      throw new Error(await response.errorMessage('Could not save the project settings.'));
    }
    runInAction(() => { this.pointShadowSlots = slots; });
  }

  private async loadFolder(folder: FolderInterface) {
    const response = await Http.get<ProjectItemRecord[]>(`/api/folders/${folder.id}`);
    if (!response.ok) {
      throw new Error('Could not load the project folder.');
    }

    const list = await response.body();
    folder.addItems(list.map((item) => this.constructProjectItem(item, folder)));
  }

  getFolder(folder: FolderInterface) {
    (async () => {
      const response = await Http.get<ProjectItemRecord[]>(`/api/folders/${folder.id}`);

      if (response.ok) {
        const list = await response.body();

        // Preserve cached scenes, selected environments and their pending loads on refresh.
        const previous = new Map(folder.items.map(item => [item.id, item]));
        runInAction(() => folder.addItems(list.map(record => {
          const item = previous.get(record.id);
          if (item && item.type === record.type && item.itemId === record.itemId
            && (isFolder(item) || item instanceof SceneProjectItem || item.type === ProjectItemType.Environment)) {
            item.name = record.name;
            return item;
          }
          return this.constructProjectItem(record, folder);
        })));
      }
    })()
  }

  getNewItemParent(): FolderInterface {
    if (this.selectedItem) {
      if (this.selectedItem.type === 'folder') {
        return this.selectedItem as FolderInterface
      }

      if (this.selectedItem.parent) {
        return this.selectedItem.parent;
      }
    }

    if (this.projectItems) {
      return this.projectItems;
    }

    throw new Error('Open a project before adding items.');
  }

  async createFolder() {
    const parent = this.getNewItemParent()

    let parentId: number | null = parent.id;
    if (parentId === -1) {
      parentId = null;
    }

    const response = await Http.post<{ name: string, parentId: number | null }, ProjectItemRecord>('/api/folders', {
      name: 'New Folder', parentId,
    });

    if (response.ok) {
      const rec = await response.body();

      const folder = new Folder(rec.id, rec.name, parent, this)

      parent.addItem(folder);
    }
  }

  private async uploadItem(file: File, url: string, parent: FolderInterface) {
    const destination = parent.id === -1 ? url : `${url}?parentId=${parent.id}`;
    const formData = new FormData();
    formData.append('file', file);

    const response = await Http.postForm<ProjectItemRecord>(destination, formData);
    if (!response.ok) {
      throw new Error(await response.errorMessage(`The server rejected the upload (HTTP ${response.status}).`));
    }

    const item = this.constructProjectItem(await response.body(), parent);
    parent.addItem(item);
    return item;
  }

  async importEnvironment(file: File) {
    const parent = this.getNewItemParent();
    if (!/\.hdr$/i.test(file.name)) throw new Error('Choose a Radiance .hdr file.');
    if (file.size > radianceLimits.fileBytes) throw new Error('HDR file exceeds 16 MiB.');
    validateRadiance(new Uint8Array(await file.arrayBuffer()));
    const item = await this.uploadItem(file, '/api/environments', parent);
    runInAction(() => { parent.open = true; });
    return item;
  }

  private async importItem(file: File, url: string) {
    const item = await this.uploadItem(file, url, this.getNewItemParent());
    runInAction(() => {
      this.selectedItem = item;
    });
  }

  importModel(file: File) {
    return this.importItem(file, '/api/models');
  }

  importTexture(file: File) {
    return this.importItem(file, '/api/textures');
  }

  addNewItem(type: ProjectItemType) {
    const parent = this.getNewItemParent()

    runInAction(() => {
      parent.newItemType = type;
    })
  }

  cancelNewItem(folder: FolderInterface) {
    runInAction(() => {
      folder.newItemType = null;
    })
  }

  static getDefaultPayload(name: string, parentId: number | undefined, type: ProjectItemType) {
    let payload: unknown = {};

    switch (type) {
      case ProjectItemType.SceneObject: {
        payload = {
          name,
          object: {},
        }

        break
      }

      case 'object2D': {
        payload = {
          name,
          object: {
            x: -0.1 / 2,
            y: 0.1 / 2,
            width: 0.1,
            height: 0.1,
          },
        }

        break
      }

      case 'shader': {
        payload = {
          name,
          descriptor: {},
        }

        break
      }

      case 'material': {
        payload = {
          name,
          shaderId: standardPbr.id,
          properties: standardPbrDefaults(),
        }
        break;
      }

      case 'particle': {
        payload = {
          name,
          descriptor: {},
        }

        break
      }

      case ProjectItemType.Scene: {
        payload = {
          name,
          scene: {
            objects: null,
          },
        }

        break
      }

      case ProjectItemType.Folder: {
        payload = {
          name,
          parentId,
        }
      }
    }

    return payload;
  }

  async createNewItem(
    name: string,
    type: ProjectItemType,
    folder: FolderInterface,
    payload?: unknown,
  ): Promise<ProjectItemLike | undefined> {
    let parentId: number | null = folder.id;
    if (parentId === -1) {
      parentId = null;
    }

    if (type === ProjectItemType.AnimationClip) return this.createAnimation(name, createClip(), folder);
    let url: string | undefined = undefined;

    switch (type) {
      case ProjectItemType.Shader: {
        url = '/api/shader-descriptors'

        break
      }

      case ProjectItemType.Material: {
        url = '/api/materials'

        break;
      }

      case ProjectItemType.Scene: {
        url = '/api/scenes'

        break
      }

      case ProjectItemType.Folder: {
        url = '/api/folders'

        break;
      }
    }

    if (!url) {
      return;
    }

    const response = await Http.post<unknown, ProjectItemRecord>(
      `${url}?parentId=${parentId}`,
      payload ?? Project.getDefaultPayload(name, parentId ?? undefined, type),
    );
    if (!response.ok) {
      throw new Error(await response.errorMessage('Could not create the project item.'));
    }

    const item = this.constructProjectItem(await response.body(), folder);
    folder.addItem(item);
    return item;
  }

  private constructProjectItem(rec: ProjectItemRecord, folder: FolderInterface): ProjectItemLike {
    switch (rec.type) {
      case ProjectItemType.AnimationClip:
        return new ClipProjectItem(rec.id, rec.name, folder, rec.itemId!, this.clips);

      case ProjectItemType.Folder:
        return new Folder(rec.id, rec.name, folder, this)

      case ProjectItemType.SceneObject:
        return new SceneObjectProjectItem(rec.id, rec.name, folder, rec.itemId)

      case ProjectItemType.Object2D:
        return new ProjectItem<GameObject2DInterface>(rec.id, rec.name, rec.type as ProjectItemType, folder, rec.itemId)

      case ProjectItemType.Shader:
        return new ShaderProjectItem(rec.id, rec.name, folder, rec.itemId)

      case ProjectItemType.Material:
        return new MaterialProjectItem(rec.id, rec.name, folder, rec.itemId)

      case ProjectItemType.Particle:
        return new ProjectItem<ParticleSystemInterface>(
          rec.id, rec.name, rec.type as ProjectItemType, folder, rec.itemId,
        )

      case ProjectItemType.Scene:
        return new SceneProjectItem(rec.id, rec.name, folder, rec.itemId)

      case ProjectItemType.Model:
        return new ModelProjectItem(rec.id, rec.name, rec.type as ProjectItemType, folder, rec.itemId)

      case ProjectItemType.Environment:
        if (rec.itemId === null) throw new Error('Missing environment asset ID.');
        return new EnvironmentProjectItem(rec.id, rec.name, folder, rec.itemId);

      case ProjectItemType.Texture:
        return new TextureProjectItem(rec.id, rec.name, folder, rec.itemId)

      case ProjectItemType.TreeNode:
        return new ProjectItem<SceneNode>(rec.id, rec.name, rec.type as ProjectItemType, folder, rec.itemId)
    }
  }

  getItemByItemId(itemId: number, type: ProjectItemType): ProjectItemLike | undefined {
    if (this.projectItems) {
      let stack: ProjectItemLike[] = [this.projectItems]

      while (stack.length > 0) {
        const item = stack[0];
        stack = stack.slice(1);

        if (item.itemId === itemId && item.type === type) {
          return item;
        }

        if (isFolder(item)) {
          stack = stack.concat(item.items)
        }
      }
    }
  }

  getAllItemsOfType(type: string): ProjectItemLike[] {
    const items: ProjectItemLike[] = [];

    if (this.projectItems) {
      let stack: ProjectItemLike[] = [this.projectItems]

      while (stack.length > 0) {
        const item = stack[0];
        stack = stack.slice(1);

        if (item.type === type) {
          items.push(item);
        }

        if (isFolder(item)) {
          stack = stack.concat(item.items)
        }
      }
    }

    return items;
  }
}

export default Project;
