import { makeAutoObservable, observable, runInAction } from 'mobx';
import Http from '../Http/src';
import { examples } from './demo';
import ClipDocument, { type ClipRecord, type ClipStorage } from './ClipDocument';

const storage: ClipStorage = {
  async save(id, expectedRevision, descriptor) {
    const response = await Http.patch<unknown, ClipRecord>(`/api/animation-clips/${id}`, {
      expectedRevision, descriptor,
    });
    if (!response.ok) throw new Error(await response.errorMessage('Could not save animation.'));
    return response.body();
  },
  async read(id) {
    const response = await Http.get<ClipRecord>(`/api/animation-clips/${id}`);
    if (!response.ok) throw new Error(await response.errorMessage('Could not load animation.'));
    return response.body();
  },
};

export default class ClipLibrary {
  documents = examples().map(({ clip, name }, i) => new ClipDocument({
    id: -1 - i, revision: 0, projectId: 0, descriptor: clip,
  }, name, storage));
  request?: { id: number };
  loadError = '';
  loading = false;

  constructor() {
    makeAutoObservable(this, { documents: observable.shallow, request: observable.ref });
  }

  get dirty() { return this.documents.some(doc => doc.dirty); }

  find(id: number) {
    return this.documents.find(doc => doc.id === id);
  }

  register(record: ClipRecord, name: string) {
    if (!this.find(record.id)) this.documents.push(new ClipDocument(record, name, storage));
  }

  remove(id: number) {
    this.documents = this.documents.filter(doc => doc.id !== id);
  }

  open(id: number) {
    this.request = { id };
  }

  async load(projectId: number) {
    if (this.loading) return;
    this.loading = true;
    try {
      const result = await Http.get<(ClipRecord & { name: string })[]>(`/api/projects/${projectId}/animation-clips`);
      if (!result.ok) throw new Error(await result.errorMessage('Could not load animation clips.'));
      const records = await result.body();
      runInAction(() => {
        for (const record of records) this.register(record, record.name);
        this.loadError = '';
      });
    } catch (cause) {
      runInAction(() => { this.loadError = cause instanceof Error ? cause.message : 'Could not load clips.'; });
    } finally {
      runInAction(() => { this.loading = false; });
    }
  }

  async canLeave() {
    for (const doc of this.documents) doc.finish();
    await Promise.all(this.documents.map(doc => doc.flush()));
    return !this.dirty || window.confirm('Some animation edits have not saved. Discard them and switch projects?');
  }
}
