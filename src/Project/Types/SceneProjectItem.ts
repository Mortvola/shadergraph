import { runInAction } from 'mobx';
import type { SceneDescriptor } from '../../Scene/Types/Types';
import type { SceneInterface } from '../../Scene/Types/Types';
import ProjectItem from './ProjectItem';
import Http from '../../Http/src';
import Scene from '../../Scene/Types/Scene';
import type { FolderInterface} from './types';
import { ProjectItemType } from './types';

class SceneProjectItem extends ProjectItem<SceneInterface> {
  constructor(id: number, name: string, parent: FolderInterface | null, itemId: number | null) {
    super(id, name, ProjectItemType.Scene, parent, itemId);
  }

  async changeName(name: string): Promise<boolean> {
    const changed = await super.changeName(name);

    if (changed) {
      runInAction(() => {
        if (this.item) {
          this.item.name = this.name;
        }
      });
    }
    return changed;
  }

  private loading?: Promise<SceneInterface | null>;
  private disposed = false;

  getItem(): Promise<SceneInterface | null> {
    if (this.disposed || this.item) return Promise.resolve(this.item);
    // Selection and opening can request the same scene concurrently.
    return this.loading ??= this.loadScene().finally(() => { this.loading = undefined; });
  }

  private async loadScene() {
    const response = await Http.get<SceneDescriptor>(`/api/scenes/${this.itemId}`);
    if (!response.ok || this.disposed) return null;
    const descriptor = await response.body();
    if (this.disposed) return null;
    const scene = await Scene.fromDescriptor(descriptor);
    if (this.disposed) {
      scene.dispose();
      return null;
    }
    runInAction(() => { this.item = scene; });
    return scene;
  }

  dispose() {
    this.disposed = true;
    this.item?.dispose();
    runInAction(() => { this.item = null; });
  }
}

export default SceneProjectItem;
