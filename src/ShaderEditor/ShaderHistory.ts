const historyLimit = 50;

export type EditGroup = 'pointer' | 'field';

export default class ShaderHistory {
  private past: string[] = [];
  private future: string[] = [];
  private group: { kind: EditGroup; start: string } | null = null;

  constructor(private current: string) {}

  get canUndo() {
    return this.past.length > 0 || (this.group !== null && this.group.start !== this.current);
  }

  get canRedo() {
    return this.future.length > 0 && (this.group === null || this.group.start === this.current);
  }

  begin(kind: EditGroup) {
    this.finish();
    this.group = { kind, start: this.current };
  }

  finish(kind?: EditGroup) {
    if (this.group && (kind === undefined || this.group.kind === kind)) {
      const { start } = this.group;
      this.group = null;
      this.push(start);
    }
  }

  record(snapshot: string) {
    const previous = this.current;
    this.current = snapshot;
    if (!this.group) {
      this.push(previous);
    }
  }

  private push(previous: string) {
    if (previous !== this.current) {
      this.past.push(previous);
      if (this.past.length > historyLimit) {
        this.past.shift();
      }
      this.future = [];
    }
  }

  step(direction: 'undo' | 'redo') {
    this.finish();
    const undo = direction === 'undo';
    const snapshot = (undo ? this.past : this.future).pop();
    if (snapshot !== undefined) {
      (undo ? this.future : this.past).push(this.current);
      this.current = snapshot;
    }
    return snapshot;
  }

  setRestoredState(snapshot: string) {
    this.current = snapshot;
  }
}
