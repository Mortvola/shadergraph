import { comparer, computed, observable, reaction, runInAction } from 'mobx';
import { sceneEnvironmentProperties, type SceneEnvironment } from '../Properties/SceneEnvironment';
import type EnvironmentProjectItem from '../Project/Types/EnvironmentProjectItem';
import { gpu } from '../Renderer/Gpu';
import { brdfTable } from './BrdfTable';
import { environmentCubes, resolutionNotice, type EnvironmentCube } from './EnvironmentCube';
import type { EnvironmentLease } from './EnvironmentManager';

const fields = sceneEnvironmentProperties.fields;

export type SceneEnvironmentBinding = Readonly<{ cube: EnvironmentCube; brdf: GPUTextureView; uniform: GPUBuffer }>;
type Status = 'unassigned' | 'loading' | 'waiting' | 'ready' | 'error' | 'released';

// One owner per displayed scene. Only asset resolution and Inspector feedback
// observe authored state. Live numeric writes and frame submission stay plain.
export default class SceneEnvironmentRuntime {
  private readonly stopSettings: () => void;
  private readonly stopAsset: () => void;
  private readonly state = observable.box<{ status: Status; error?: string }>({ status: 'unassigned' });
  private entry?: EnvironmentProjectItem;
  private lease?: EnvironmentLease<EnvironmentCube>;
  private current?: SceneEnvironmentBinding;
  private authored: Readonly<SceneEnvironment>;
  private liveIntensity: number;
  private liveBackgroundIntensity: number;
  private liveRotation: number;
  private dirty = true;
  private readonly data = new Float32Array(4);

  constructor(
    read: () => Readonly<SceneEnvironment>,
    resolve: (id: number) => EnvironmentProjectItem | undefined,
  ) {
    const settings = computed(read);
    this.authored = settings.get();
    this.liveIntensity = this.authored.intensity;
    this.liveRotation = this.authored.rotation;
    this.liveBackgroundIntensity = this.authored.backgroundIntensity;
    this.stopSettings = reaction(() => settings.get(), next => {
      if (next.intensity !== this.authored.intensity) this.intensity = next.intensity;
      if (next.rotation !== this.authored.rotation) this.rotation = next.rotation;
      if (next.backgroundMode !== this.authored.backgroundMode) this.dirty = true;
      if (next.backgroundIntensity !== this.authored.backgroundIntensity) {
        this.backgroundIntensity = next.backgroundIntensity;
      }
      this.authored = next;
    });
    // Numeric edits must not traverse the project tree. Observe the project item
    // itself so a late folder load or metadata replacement can repair the binding.
    const reference = computed(() => settings.get().assetId);
    this.stopAsset = reaction(() => {
      const id = reference.get();
      const entry = id === null ? undefined : resolve(id);
      return { id, entry, revision: entry?.item?.revision, error: entry?.loadError };
    }, ({ id, entry, error }) => {
      this.detach();
      this.entry = entry;
      if (id === null) return this.report('unassigned');
      if (!entry) return this.report('error', 'Environment #' + id + ' is unavailable.');
      if (!entry.item) {
        if (error) return this.report('error', error);
        this.report('loading');
        void entry.getItem();
        return;
      }
      try {
        this.lease = environmentCubes.acquire(entry.item, () => this.refresh());
      } catch (cause) {
        return this.report('error', cause instanceof Error ? cause.message : 'Could not prepare environment.');
      }
      this.refresh();
    }, { fireImmediately: true, equals: comparer.shallow });
  }

  get assetRevision() { return this.entry?.item?.revision; }
  get assetId() { return this.authored.assetId; }
  get backgroundMode() { return this.authored.backgroundMode; }
  get status() { return this.state.get().status; }
  get error() { return this.state.get().error; }
  get notice() {
    if (this.status === 'ready' && this.current && this.entry?.item) {
      return resolutionNotice(this.current.cube, this.entry.item.width);
    }
  }
  get canRetry() { return this.status === 'error' && (!!this.lease || !!this.entry?.loadError); }
  get binding() { return this.current; }

  get intensity() { return this.liveIntensity; }
  set intensity(value: number) {
    if (this.liveIntensity === value) return;
    this.liveIntensity = fields.intensity.codec.decode(value);
    this.dirty = true;
  }

  get backgroundIntensity() { return this.liveBackgroundIntensity; }
  set backgroundIntensity(value: number) {
    if (this.liveBackgroundIntensity === value) return;
    this.liveBackgroundIntensity = fields.backgroundIntensity.codec.decode(value);
    if (this.backgroundMode === 'Environment') this.dirty = true;
  }

  get rotation() { return this.liveRotation; }
  set rotation(value: number) {
    if (this.liveRotation === value) return;
    this.liveRotation = fields.rotation.codec.decode(value);
    this.dirty = true;
  }

  reset() {
    this.intensity = this.authored.intensity;
    this.rotation = this.authored.rotation;
    this.backgroundIntensity = this.authored.backgroundIntensity;
  }

  private report(status: Status, error?: string) {
    runInAction(() => this.state.set({ status, error }));
  }

  private async refresh() {
    const lease = this.lease;
    const state = lease?.state;
    this.discardBinding();
    if (!state || state.status === 'released') return;
    if (state.status === 'error') return this.report('error', state.error.message);
    if (state.status !== 'ready') return this.report(state.status);
    this.report('loading');
    try {
      const brdf = await brdfTable();
      // Asset switches, disposal and device replacement invalidate this state.
      if (lease.state !== state) return;
      const uniform = gpu.device.createBuffer({
        label: 'Scene environment settings', size: this.data.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.current = { cube: state.resource, brdf, uniform };
      this.data[0] = NaN;
      this.dirty = true;
      this.report('ready');
    } catch (cause) {
      if (lease.state === state) {
        this.report('error', cause instanceof Error ? cause.message : 'Could not prepare environment lighting.');
      }
    }
  }

  // Called immediately before submitting the view. Pack the trig pair once
  // per change so all future lighting and background passes share the yaw.
  flush() {
    if (!this.dirty || !this.current) return;
    const intensity = Math.fround(this.liveIntensity);
    const cos = Math.fround(Math.cos(this.liveRotation));
    const sin = Math.fround(Math.sin(this.liveRotation));
    // Zero is an opaque black panorama. Reserve -1 for the default background.
    const background = this.backgroundMode === 'Environment' ? Math.fround(this.liveBackgroundIntensity) : -1;
    if (this.data[0] !== intensity || this.data[1] !== cos || this.data[2] !== sin || this.data[3] !== background) {
      this.data[0] = intensity;
      this.data[1] = cos;
      this.data[2] = sin;
      this.data[3] = background;
      gpu.device.queue.writeBuffer(this.current.uniform, 0, this.data);
    }
    this.dirty = false;
  }

  retry() {
    if (!this.canRetry) return;
    if (this.lease?.state.status === 'ready') this.refresh();
    else if (this.lease) this.lease.retry();
    else runInAction(() => { void this.entry?.getItem(); });
  }

  private discardBinding() {
    this.current?.uniform.destroy();
    this.current = undefined;
  }

  private detach() {
    this.discardBinding();
    this.lease?.release();
    this.lease = undefined;
    this.entry = undefined;
  }

  dispose() {
    this.stopSettings();
    this.stopAsset();
    this.detach();
    this.report('released');
  }
}
