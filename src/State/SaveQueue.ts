import { observable, runInAction } from 'mobx';

class SaveQueue<Key> {
  readonly errors = observable.map<Key, string>();
  pending = Promise.resolve();

  enqueue(key: Key, failure: string, save: () => Promise<void>) {
    this.pending = this.pending.then(async () => {
      try {
        await save();
        runInAction(() => { this.errors.delete(key) });
      } catch (error) {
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
