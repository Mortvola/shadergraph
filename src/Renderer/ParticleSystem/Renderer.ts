import PSModule from '../Properties/PSModule';
import type { RendererDescriptor } from './Types';
import type ParticleRuntime from './ParticleRuntime';
import type { ParticleLoadError } from './ParticleRuntime';
import { removeUndefinedKeys } from '../Properties/Types';
import { PSMaterialItem, PSMeshItem, PSRenderAlignment, PSRenderMode } from '../Properties/Property';
import { observable, runInAction } from 'mobx';

class Renderer extends PSModule {
  mode: PSRenderMode;

  materialId: PSMaterialItem;

  meshId: PSMeshItem;

  @observable.ref
  private accessor loadError: ParticleLoadError | undefined;

  get meshLoadError() {
    return this.loadError?.kind === 'mesh' ? this.loadError.message : undefined;
  }

  get materialLoadError() {
    return this.loadError?.kind === 'material' ? this.loadError.message : undefined;
  }

  renderAlignment: PSRenderAlignment;

  constructor(
    descriptor?: RendererDescriptor,
    defaultDescriptor?: RendererDescriptor,
    onChange?: () => void,
    private readonly runtime?: ParticleRuntime,
  ) {
    super(descriptor?.enabled, defaultDescriptor?.enabled, onChange);

    if (runtime) runtime.onLoadError = error => runInAction(() => { this.loadError = error; });

    this.materialId = new PSMaterialItem(
      descriptor?.materialId, this.notifyChange,
    )

    this.meshId = new PSMeshItem(descriptor?.meshId, this.notifyChange)

    this.mode = new PSRenderMode(
      descriptor?.mode, defaultDescriptor?.mode, this.notifyChange,
    );

    this.renderAlignment = new PSRenderAlignment(
      descriptor?.renderAlignment, defaultDescriptor?.renderAlignment,
      this.notifyChange,
    );
  }

  update(descriptor?: RendererDescriptor, override = false, reset = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    this.mode.applyModifications(descriptor.mode, override);
    this.renderAlignment.applyModifications(descriptor.renderAlignment, override);
    if (reset || Object.hasOwn(descriptor, 'materialId')) {
      this.materialId.replace(descriptor.materialId, override);
    }
    if (reset || Object.hasOwn(descriptor, 'meshId')) {
      this.meshId.replace(descriptor.meshId, override);
    }
  }

  private notifyChange = () => {
    this.onChange?.();
  };

  toDescriptor(overridesOnly: boolean): RendererDescriptor | undefined {
    const descriptor = {
      enabled: this.enabled.toDescriptor(overridesOnly),
      mode: this.mode.toDescriptor(overridesOnly),
      materialId: this.materialId?.toDescriptor(overridesOnly),
      meshId: this.meshId?.toDescriptor(overridesOnly),
      renderAlignment: this.renderAlignment.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }

  retryAssets() {
    this.runtime?.retryAssets();
  }

  setMesh(meshId: number | undefined, override: boolean, autosave = true) {
    runInAction(() => {
      if (this.meshId.get() === meshId) this.retryAssets();
      if (autosave) {
        this.meshId.set(meshId, override);
      } else {
        this.meshId.replace(meshId, override);
      }
    })
  }
}

export default Renderer;
