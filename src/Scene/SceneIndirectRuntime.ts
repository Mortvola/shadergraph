import { observable, reaction, runInAction } from 'mobx';
import { gpu } from '../Renderer/Gpu';
import { bakeIndirect } from '../Renderer/Indirect/Bake';
import type Renderer from '../Renderer/Renderer';
import type { SceneInterface } from './Types/Types';
import { indirectInputs } from './IndirectInputs';
import { decodeBake, encodeBake, lightingRecord, qualities, type Quality } from './IndirectStorage';

type Status = 'Loading' | 'Missing' | 'Baking' | 'Ready' | 'Stale' | 'Failed' | 'Clearing';
type Saved = NonNullable<Awaited<ReturnType<typeof lightingRecord>>>;

export default class SceneIndirectRuntime {
  private readonly state = observable.box<Status>('Loading');
  private phase: Status = 'Loading';
  private readonly failure = observable.box<string>();
  private readonly fraction = observable.box(0);
  private readonly preset = observable.box<Quality>('Preview');
  private readonly preview = observable.box(false);
  private readonly stored = observable.box(false);
  private savedInputs?: string;
  private pending?: Saved;
  private job?: AbortController;
  private input?: ReturnType<typeof indirectInputs>;
  private stop?: () => void;
  private unwatch?: () => void;
  private disposed = false;
  private installed = false;
  private restoreNeeded = false;
  private readonly key: string;

  constructor(private scene: SceneInterface, private renderer: Renderer, projectId: number) {
    this.key = projectId + '/' + scene.id;
    void this.open();
  }

  get status() { return this.state.get(); }
  get quality() { return this.preset.get(); }
  get progress() { return this.fraction.get(); }
  get error() { return this.failure.get(); }
  get saved() { return this.stored.get(); }
  get blocked() {
    if (this.scene.lightingPreview?.activeId) return 'Exit lighting preview before baking.';
    if (this.preview.get() || this.renderer.playback?.active || this.renderer.playback?.solo) {
      return 'Stop playback and animation preview before baking.';
    }
    if (this.scene.probeEditPending || this.scene.sceneHistoryPending) return 'Finish editing before baking.';
    if (this.scene.saveErrors.size) return 'Resolve scene save errors first.';
    return this.scene.treeError || undefined;
  }

  setPreview(active: boolean) {
    runInAction(() => this.preview.set(active));
    if (active) this.cancel();
  }

  private update(status: Status, message?: string) {
    this.phase = status;
    runInAction(() => {
      this.state.set(status);
      this.failure.set(message);
    });
  }

  private start(status: Status) {
    this.job?.abort();
    this.update(status);
    this.job = new AbortController();
    return this.job.signal;
  }

  private fail(signal: AbortSignal, error: unknown) {
    if (signal.aborted) return;
    this.job = undefined;
    if (!this.saved) this.release();
    this.update('Failed',error instanceof Error ? error.message : String(error));
  }

  private async open() {
    const signal = this.start('Loading');
    try {
      const saved = await lightingRecord(this.key,signal);
      if (signal.aborted) return;
      this.job = undefined;
      if (saved === undefined) return this.update('Missing');
      runInAction(() => this.stored.set(true));
      if (!saved || typeof saved.inputs !== 'string') throw new Error('Invalid saved bake. Rebake or clear it.');
      this.pending = saved;
      this.savedInputs = saved.inputs;
      this.observe();
    } catch (e) { this.fail(signal,e); }
  }

  private observe() {
    if (this.stop) return;
    this.renderer.onIndirectFrame = this.frame;
    this.stop = reaction(() => indirectInputs(this.scene,this.renderer), next => {
      const previous = this.input;
      this.unwatch?.();
      this.input = next;
      this.unwatch = next.watch();
      if (previous && previous.inputs === next.inputs && previous.blocked === next.blocked
        && previous.root === next.root) return;
      if (this.phase === 'Clearing') return;
      if (this.job) this.cancelJob();
      this.detach();
      this.restoreNeeded = this.saved && (!this.savedInputs || this.savedInputs === next.inputs || !!this.pending);
      if (this.saved) this.update(this.restoreNeeded && !next.blocked ? 'Loading' : 'Stale',next.blocked);
      else if (previous) {
        this.release();
        this.update('Missing','Scene changed. Bake again when editing is complete.');
      }
    }, { fireImmediately: true, scheduler: run => queueMicrotask(run) });
  }

  private detach() {
    if (this.installed) this.renderer.clearIndirectLighting();
    this.installed = false;
  }

  private cancelJob() {
    this.job?.abort();
    this.job = undefined;
  }

  // Called after the first frame has prepared the combine pass. Avoid any
  // scene traversal, serialization or storage access on steady-state frames.
  private frame = () => {
    const input = this.input;
    if (!input || input.blocked || this.disposed) return false;
    const valid = input.current();
    if (this.restoreNeeded && !valid && this.phase === 'Loading') this.update('Stale');
    if (this.phase === 'Baking' && (!valid || this.renderer.playback?.active || this.renderer.playback?.solo)) {
      this.cancel();
    }
    if (this.installed && !this.renderer.indirectLighting) {
      this.installed = false;
      this.restoreNeeded = true;
    }
    if (!this.job && this.restoreNeeded && valid) {
      this.restoreNeeded = false;
      void this.restore(input);
    } else if (this.installed && !this.job) {
      if (!valid && this.phase === 'Ready') this.update('Stale');
      if (valid && this.phase === 'Stale') this.update('Ready');
    }
    return valid;
  };

  private async restore(input: NonNullable<typeof this.input>) {
    const signal = this.start('Loading');
    try {
      const saved = this.pending ?? await lightingRecord(this.key,signal);
      signal.throwIfAborted();
      this.pending = undefined;
      if (!saved) throw new Error('Saved bake unavailable.');
      this.savedInputs = saved.inputs;
      const receivers = saved.inputs === input.inputs ? input.layout().receivers : [];
      const bake = await decodeBake(this.key,input.inputs,saved,receivers);
      signal.throwIfAborted();
      runInAction(() => this.preset.set(saved.quality));
      if (!bake) {
        this.job = undefined;
        return this.update('Stale');
      }
      const ok = await this.renderer.setIndirectLighting(input.root,bake,true,{
        current: () => !signal.aborted && !!this.input?.current(),
      });
      signal.throwIfAborted();
      this.job = undefined;
      this.installed = ok;
      this.restoreNeeded = !ok;
      this.update(ok ? 'Ready' : 'Stale');
    } catch (e) { this.fail(signal,e); }
  }

  async bake(quality: Quality = this.quality) {
    if (this.disposed || this.job || this.blocked) return;
    this.observe();
    const input = this.input!;
    const signal = this.start('Baking');
    runInAction(() => this.fraction.set(0));
    const current = () => !signal.aborted && !this.blocked && !!this.input?.current();
    try {
      if (input.blocked) throw new Error(input.blocked);
      if (!current()) throw new Error('Reset runtime changes to static inputs before baking.');
      const { receivers, grid } = input.layout();
      const snapshot = await input.capture(gpu.device,receivers,signal);
      const bake = await bakeIndirect(snapshot,{ ...qualities[quality], grid, signal,
        progress: (n,total) => runInAction(() => this.fraction.set(n/total)) });
      signal.throwIfAborted();
      const saved = await encodeBake(this.key,input.inputs,quality,bake);
      signal.throwIfAborted();
      const ok = await this.renderer.setIndirectLighting(input.root,bake,true,{
        current, save: async () => { await lightingRecord(this.key,signal,saved,current); },
      });
      signal.throwIfAborted();
      if (!ok) throw new Error('Scene changed during baking. Try again.');
      this.savedInputs = input.inputs;
      this.pending = undefined;
      this.restoreNeeded = false;
      this.installed = true;
      this.job = undefined;
      runInAction(() => {
        this.stored.set(true);
        this.preset.set(quality);
      });
      this.update('Ready');
    } catch (e) { this.fail(signal,e); }
  }

  cancel() {
    if (this.phase !== 'Baking') return;
    this.cancelJob();
    if (!this.saved) this.release();
    this.update(this.installed && this.input?.current() ? 'Ready' : this.saved ? 'Stale' : 'Missing');
  }

  private release() {
    this.stop?.();
    this.stop = undefined;
    this.unwatch?.();
    this.unwatch = undefined;
    this.input = undefined;
    this.pending = undefined;
    this.restoreNeeded = false;
    if (this.renderer.onIndirectFrame === this.frame) this.renderer.onIndirectFrame = undefined;
    this.detach();
  }

  async clear() {
    if (this.disposed || this.phase === 'Clearing') return;
    const signal = this.start('Clearing');
    try {
      await lightingRecord(this.key,signal,null);
      signal.throwIfAborted();
      this.job = undefined;
      this.release();
      this.savedInputs = undefined;
      runInAction(() => this.stored.set(false));
      this.update('Missing');
    } catch (e) { this.fail(signal,e); }
  }

  dispose() {
    this.disposed = true;
    this.cancelJob();
    this.release();
  }
}
