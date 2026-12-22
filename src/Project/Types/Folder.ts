import { makeObservable, observable, runInAction } from 'mobx';
import ProjectItem from './ProjectItem';
import type { FolderInterface, ProjectInterface, ProjectItemLike} from './types';
import { lightingRecord } from '../../Scene/IndirectStorage';
import { ProjectItemType, isFolder, isSceneItem } from './types';
import Http from '../../Http/src';

class Folder extends ProjectItem<FolderInterface> implements FolderInterface {
  private static pendingMoves = new WeakMap<ProjectInterface, Promise<void>>();

  static waitForMoves(project: ProjectInterface) {
    return Folder.pendingMoves.get(project);
  }

  items: ProjectItemLike[] = []

  project: ProjectInterface

  newItemType: ProjectItemType | null = null;

  open = true;

  constructor(id: number, name: string, parent: FolderInterface | null, project: ProjectInterface) {
    super(id, name, ProjectItemType.Folder, parent, null)

    this.project = project;

    makeObservable(this, {
      items: observable,
      newItemType: observable,
      open: observable,
    })
  }

  toggleOpen() {
    runInAction(() => {
      this.open = !this.open;
    })
  }

  isAncestor(item: ProjectItemLike): boolean {
    if (isFolder(item)) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      let folder: FolderInterface | null = this;
      while (folder) {
        if (folder.id === item.id) {
          return true;
        }

        folder = folder.parent;
      }
    }

    return false;
  }

  sortItems() {
    this.items.sort((a, b) => {
      if (a.type === 'folder') {
        if (b.type === 'folder') {
          return a.name.localeCompare(b.name)
        }

        return -1;
      }

      if (b.type === 'folder') {
        return 1;
      }

      return a.name.localeCompare(b.name)
    })
  }

  addItem(item: ProjectItemLike): void {
    runInAction(() => {
      if (!this.items.some((child) => child.id === item.id)) {
        this.items = this.items.concat([item]);
        this.sortItems();
      }
    })
  }

  moveItem(item: ProjectItemLike): Promise<void> {
    // Recheck the tree after earlier moves, which may have changed the destination's ancestry.
    const move = (Folder.pendingMoves.get(this.project) ?? Promise.resolve()).then(async () => {
      const oldParent = item.parent;
      if (oldParent === this) {
        return;
      }

      if (!oldParent || this.isAncestor(item)) {
        throw new Error('Invalid move destination');
      }

      const response = await Http.patch(`/api/folders/${item.id}`, {
        parentId: this.id === -1 ? null : this.id,
      });
      if (!response.ok) {
        throw new Error(`Move failed with status ${response.status}`);
      }

      runInAction(() => {
        oldParent.items = oldParent.items.filter((child) => child.id !== item.id);
        item.parent = this;
        this.addItem(item);
      });
    });
    Folder.pendingMoves.set(this.project, move.catch(() => {}));
    return move;
  }

  addItems(items: ProjectItemLike[]): void {
    runInAction(() => {
      this.items = items;

      this.sortItems();

      for (const item of this.items) {
        item.parent = this;
      }
    })
  }

  async deleteItem(item: ProjectItemLike) {
    const response = await Http.delete(`/api/folders/${item.id}`)

    if (!response.ok) {
      const error: unknown = await response.body();
      if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
        throw new Error(error.message);
      }
      throw new Error('Could not delete the project item.');
    }

    // Only retire derived data once the server has accepted deletion.
    const projectId = this.project.projectId;
    if (projectId !== undefined) {
      const cleanup: Promise<unknown>[] = [];
      const retire = (entry: ProjectItemLike) => {
        if (isFolder(entry)) entry.items.forEach(retire);
        else if (isSceneItem(entry) && entry.itemId !== null) {
          entry.item?.indirectRuntime?.dispose();
          cleanup.push(lightingRecord(projectId + '/' + entry.itemId,new AbortController().signal,null)
            .catch(error => console.warn('Could not clear deleted scene lighting',error)));
        }
      };
      retire(item);
      await Promise.all(cleanup);
    }

    runInAction(() => {
      const index = this.items.findIndex((i) => i.id === item.id)

      if (index !== -1) {
        // Remove from the parent.
        this.items = [
          ...this.items.slice(0, index),
          ...this.items.slice(index + 1),
        ]

        item.parent = null;
      }

      if (item === this.project.selectedItem) {
        this.project.selectedItem = null;
      }
    })
  }
}

export default Folder;
