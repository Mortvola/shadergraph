import { observable, runInAction } from 'mobx';
import Http from '../../Http/src';
import type { RadianceMetadata } from '../../Environment/Radiance';
import ProjectItem from './ProjectItem';
import { type FolderInterface, ProjectItemType } from './types';

// The folder entry owns the mutable display name. Cache only source metadata.
export interface EnvironmentMetadata extends RadianceMetadata {
  id: number;
  projectId: number;
  revision: number;
}

export default class EnvironmentProjectItem extends ProjectItem<EnvironmentMetadata> {
  @observable accessor loadError: string | null = null;
  private pending?: Promise<EnvironmentMetadata | null>;

  constructor(id: number, name: string, folder: FolderInterface, assetId: number) {
    super(id, name, ProjectItemType.Environment, folder, assetId);
  }

  async getItem() {
    if (this.item) return this.item;
    this.pending ??= this.load().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async load() {
    runInAction(() => { this.loadError = null; });
    try {
      const response = await Http.get<EnvironmentMetadata>(`/api/environments/${this.itemId}`);
      if (!response.ok) {
        throw new Error(await response.errorMessage('Could not load environment metadata.'));
      }
      const { id, projectId, width, height, importerVersion, revision } = await response.body();
      if (id !== this.itemId || importerVersion !== 1) {
        throw new Error('Unsupported environment metadata. Check the server version.');
      }
      runInAction(() => { this.item = { id, projectId, width, height, importerVersion, revision }; });
      return this.item;
    } catch (error) {
      runInAction(() => {
        this.loadError = error instanceof Error ? error.message : 'Could not load environment metadata.';
      });
      return null;
    }
  }
}
