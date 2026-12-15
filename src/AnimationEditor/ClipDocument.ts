import { comparer, makeAutoObservable, observable, runInAction } from 'mobx';
import type { Clip } from '../Animation/Clip';

export type ClipRecord = { id: number, projectId: number, revision: number, descriptor: Clip };
export type ClipStorage = {
  save: (id: number, expectedRevision: number, descriptor: Clip) => Promise<ClipRecord>;
  read: (id: number) => Promise<ClipRecord>;
};

// Each clip owns its history and a single writer. Edits use immutable clip
// snapshots so the in-flight request can never be changed by a later gesture.
export default class ClipDocument {
  id: number;
  name: string;
  clip: Clip;
  revision: number;
  saving = false;
  error = '';
  private saved: Clip;
  private undoStack: Clip[] = [];
  private redoStack: Clip[] = [];
  private gesture?: Clip;
  private submitted?: Clip;
  private pending?: Promise<void>;
  private storage: ClipStorage;

  constructor(record: ClipRecord, name: string, storage: ClipStorage) {
    this.id = record.id;
    this.revision = record.revision;
    this.name = name;
    this.saved = this.clip = record.descriptor;
    this.storage = storage;
    type PrivateFields = 'saved' | 'gesture' | 'submitted' | 'storage' | 'pending' | 'undoStack' | 'redoStack';
    makeAutoObservable<this, PrivateFields>(this, {
      saved: observable.ref, clip: observable.ref, gesture: observable.ref, submitted: false,
      storage: false, pending: false, undoStack: observable.shallow, redoStack: observable.shallow,
    });
  }

  get temporary() { return this.id < 0; }
  get dirty() { return !this.temporary && (this.saving || !!this.error || this.clip !== this.saved); }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  begin() {
    this.gesture ??= this.clip;
  }

  change(next: Clip) {
    if (next === this.clip) return;
    const previous = this.clip;
    this.clip = next;
    if (!this.gesture) this.commit(previous);
  }

  finish(cancel = false) {
    const previous = this.gesture;
    this.gesture = undefined;
    if (!previous) return;
    if (cancel) {
      this.clip = previous;
      this.flush();
    }
    else this.commit(previous);
  }

  private commit(previous: Clip) {
    if (comparer.structural(previous, this.clip)) {
      this.clip = previous;
      this.flush();
      return;
    }
    this.undoStack.push(previous);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    this.flush();
  }

  history(redo: boolean) {
    this.finish();
    const next = (redo ? this.redoStack : this.undoStack).pop();
    if (!next) return;
    (redo ? this.undoStack : this.redoStack).push(this.clip);
    this.clip = next;
    this.flush();
  }

  flush(): Promise<void> {
    if (this.pending) return this.pending;
    if (this.temporary || this.error || this.gesture || this.saved === this.clip) return Promise.resolve();
    this.saving = true;
    this.pending = this.write();
    return this.pending;
  }

  private async write() {
    try {
      while (!this.gesture && this.clip !== this.saved) {
        const snapshot = this.clip;
        this.submitted = snapshot;
        const result = await this.storage.save(this.id, this.revision, snapshot);
        runInAction(() => {
          this.revision = result.revision;
          this.saved = snapshot;
          this.submitted = undefined;
        });
      }
    } catch (cause) {
      runInAction(() => { this.error = cause instanceof Error ? cause.message : 'Could not save animation.'; });
    } finally {
      runInAction(() => { this.saving = false; this.pending = undefined; });
    }
  }

  async recover(discard: boolean) {
    if (this.saving) return;
    const local = this.clip;
    this.saving = true;
    try {
      const remote = await this.storage.read(this.id);
      runInAction(() => {
        if (discard) {
          if (this.clip !== local) throw new Error('Edited during reload. Review the local changes and retry.');
          this.saved = this.clip = remote.descriptor;
          this.undoStack = [];
          this.redoStack = [];
          this.gesture = undefined;
        } else if (this.submitted && comparer.structural(remote.descriptor, this.submitted)) {
          // The server committed but the acknowledgment never arrived.
          this.saved = this.submitted;
        } else if (remote.revision !== this.revision) {
          throw new Error('The clip changed elsewhere. Save a copy or reload the server version.');
        }
        this.revision = remote.revision;
        this.submitted = undefined;
        this.error = '';
      });
    } catch (cause) {
      runInAction(() => { this.error = cause instanceof Error ? cause.message : 'Could not recover animation.'; });
    } finally {
      runInAction(() => { this.saving = false; });
    }
    await this.flush();
  }
}
