import { observable, runInAction } from 'mobx';

class SaveQueue<Key> {
  readonly errors = observable.map<Key, string>();
  readonly unsaved = new Set<Key>();
  pending = Promise.resolve();

  enqueue(key: Key, failure: string, save: () => Promise<void>, isDraft = true) {
    this.pending = this.pending.then(async () => {
      try {
        await save();
        this.unsaved.delete(key);
        runInAction(() => { this.errors.delete(key) });
      } catch (error) {
        if (isDraft) {
          this.unsaved.add(key);
        }
        const detail = error instanceof Error ? error.message : '';
        runInAction(() => {
          this.errors.set(key, detail ? `${failure} ${detail}` : failure);
        });
      }
    });
    return this.pending;
  }
}

export default SaveQueue;
