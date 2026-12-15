import { runInAction } from 'mobx';
import type ClipLibrary from '../../AnimationEditor/ClipLibrary';
import ProjectItem from './ProjectItem';
import { ProjectItemType, type FolderInterface } from './types';

export default class ClipProjectItem extends ProjectItem<never> {
  constructor(id: number, name: string, folder: FolderInterface, clipId: number, private library: ClipLibrary) {
    super(id, name, ProjectItemType.AnimationClip, folder, clipId);
  }

  async changeName(name: string) {
    const changed = await super.changeName(name);
    const doc = this.library.find(this.itemId!);
    if (changed && doc) runInAction(() => { doc.name = this.name; });
    return changed;
  }

  async delete() {
    const doc = this.library.find(this.itemId!);
    if (doc?.dirty) throw new Error('Resolve pending animation edits before deleting this clip.');
    await super.delete();
    this.library.remove(this.itemId!);
  }
}
