import { comparer, observable, reaction, runInAction } from 'mobx';
import { gpu } from '../Renderer/Gpu';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import type Renderer from '../Renderer/Renderer';
import type ReflectionProbeProps from '../Renderer/Properties/ReflectionProbeProps';
import type { ProbeSettings } from '../Renderer/Properties/ReflectionProbeProps';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type CubeProps from '../Renderer/Properties/CubeProps';
import type TransformProps from '../Renderer/Properties/TransformProps';
import type SceneNode from './Types/SceneNode';
import type { SceneInterface } from './Types/Types';

type Status = 'Needs capture' | 'Capturing' | 'Ready' | 'Stale' | 'Failed';

function center(node: SceneNode) {
  const m = node.renderNode.transform;
  return [m[12], m[13], m[14]];
}

export function probeSettings(props: ReflectionProbeProps): ProbeSettings {
  return {
    enabled: props.enabled.get(), sizeX: props.sizeX.get(), sizeY: props.sizeY.get(), sizeZ: props.sizeZ.get(),
    fadeDistance: props.fadeDistance.get(), intensity: props.intensity.get(),
  };
}

// Mobility is an optimization hint. Changing it cannot change a captured pixel.
function capturePose(node: SceneNode) {
  const props = node.sceneObject.components.Transform as TransformProps | undefined;
  return props && [[...props.translate.get()], [...props.rotate.get()], [...props.scale.get()]];
}

// Only authored values are observed. A camera, particle or empty branch contributes
// no transform unless it is also an ancestor of an included drawable or light.
function dependencies(root: SceneNode, output = false) {
  let blocked: string | undefined;
  const items: unknown[] = [];
  function visit(node: SceneNode) {
    const c = node.sceneObject.components;
    if (output ? !node.renderNode.active : node.enabledProperty?.get() === false) return;
    const start = items.length;
    if (!output && c.Light) items.push(c.Light.toDescriptor(false));
    const surface = (c.Mesh ?? c.Cube) as MeshProps | CubeProps | undefined;
    if (surface) {
      const binding = node.probeSurface;
      const edgeId = 'edgeMaterialId' in surface ? surface.edgeMaterialId.get() : undefined;
      const edgeOnly = binding && 'edgeOnly' in binding.runtime && binding.runtime.edgeOnly;
      const primary = edgeOnly ? edgeId : surface.materialId.get();
      const finishes = [{ material: binding?.drawable?.authoredMaterial, id: primary }];
      if (binding?.edgeDrawable) finishes.push({ material: binding.edgeDrawable.authoredMaterial, id: edgeId });
      for (const { material, id } of finishes) {
        const asset = id && materialManager.captureState(id);
        if (!material || binding?.loading || (asset && (asset.pending || asset.editing))) {
          blocked = 'Waiting for geometry and materials.';
        }
        const settings = material?.pipeline.settings;
        if (material && (output || material.decal || (settings?.lit && !settings.transparent))) {
          if (material.hasMissingTextures || materialManager.getRenderError(id)) {
            blocked = 'Resolve missing material or texture assets first.';
          }
          const textures = material.captureTextures.map(texture => {
            if (texture?.updatingFlipY) blocked = 'Waiting for texture updates.';
            return texture && [texture.id, texture.flipY];
          });
          if (!output) {
            items.push([c.Mesh ? 'Mesh' : 'Cube', surface.toDescriptor(false), asset && asset.revision, textures]);
          }
        }
      }
    }
    for (const child of node.children) visit(child);
    if (items.length !== start) {
      items.push([node.sceneId, node.id, capturePose(node), items.length - start]);
    }
  }
  visit(root);
  return { items, blocked };
}

// Output also includes unlit and transparent surfaces. Skip the probe's
// authored snapshots when only checking whether the frame is ready.
export function outputAssetWait(root: SceneNode) {
  return dependencies(root, true).blocked;
}

export default class SceneProbeRuntime {
  private readonly state = observable.box<Status>('Needs capture');
  private readonly failure = observable.box<string>();
  private readonly preview = observable.box(false);
  private readonly context = observable.box(0);
  private readonly stops: (() => void)[] = [];
  private generation = 0;
  private revision = 0;
  private origin?: number[];
  private disposed = false;
  private readonly scene: SceneInterface;
  private readonly renderer: Renderer;

  constructor(scene: SceneInterface, renderer: Renderer) {
    this.scene = scene;
    this.renderer = renderer;
    renderer.onProbeReset = this.onReset;
    renderer.onProbeContextChange = () => runInAction(() => this.context.set(this.context.get() + 1));
    this.stops.push(gpu.onDeviceChanged(() => {
      this.cancel();
      renderer.onProbeContextChange?.();
    }));
    this.stops.push(reaction(() => this.node, () => this.cancel()));
    this.stops.push(reaction(() => {
      const owner = this.node?.sceneObject.components.ReflectionProbe as ReflectionProbeProps | undefined;
      return owner && probeSettings(owner);
    }, settings => {
      if (settings) renderer.updateProbeSettings(settings);
    }, { equals: comparer.structural }));

    // An old cube cannot follow its owner, even during an interactive move.
    this.stops.push(reaction(() => {
      this.context.get();
      const node = this.node;
      if (!node || this.preview.get() || renderer.playback?.active || renderer.playback?.solo) return;
      this.observePlacement(node);
      return center(node);
    }, () => this.checkOrigin(), { equals: comparer.shallow, scheduler: run => queueMicrotask(run) }));

    // Hold the last committed snapshot through a draft, loader or playback.
    // Re-evaluate on edit notifications, never from the render loop.
    let previous: unknown;
    this.stops.push(reaction(() => {
      const node = this.node;
      if (!node) return null;
      if (this.busy || !scene.root) return;
      const { items, blocked } = dependencies(scene.root);
      if (blocked) return { blocked };
      const { assetId, intensity, rotation } = scene.environment;
      return { items, assetId, intensity, rotation,
        slots: renderer.pointShadowSlotCount, fit: renderer.fitShadowCascadesToView };
    }, snapshot => {
      runInAction(() => this.assets.set(snapshot?.blocked));
      if (snapshot === null) previous = undefined;
      if (!snapshot || snapshot.blocked) {
        if (this.status === 'Capturing') this.cancel();
        return;
      }
      // The renderer applies transform patches in the same turn as the property edit.
      const changed = previous && !comparer.structural(previous, snapshot);
      previous = snapshot;
      if (changed) this.invalidate();
      this.checkOrigin();
    }, { fireImmediately: true, scheduler: run => queueMicrotask(run) }));
    this.stops.push(reaction(() => scene.environmentRuntime?.status, () => this.invalidate()));
  }

  private readonly assets = observable.box<string>();

  setPreview(active: boolean) {
    runInAction(() => this.preview.set(active));
  }

  private observePlacement(node: SceneNode) {
    for (let n: SceneNode | undefined = node; n; n = n.parent) {
      capturePose(n);
    }
  }

  get node() {
    const node = this.scene.activeProbeNode;
    if (!node || this.scene.activeProbeStatus !== 'resolved') return;
    for (let n: SceneNode | undefined = node; n; n = n.parent) {
      if (n.enabledProperty?.get() === false) return;
    }
    return node;
  }

  get status() {
    const status = this.state.get();
    return status === 'Ready' && this.scene.lightingPreview?.activeId ? 'Stale' : status;
  }
  get error() { return this.failure.get(); }

  private get busy() {
    this.context.get();
    const session = this.renderer.playback;
    if (this.preview.get()) return 'Stop the animation preview to refresh.';
    if (session?.active || session?.solo) return 'Stop playback to refresh.';
    if (this.scene.probeEditPending) return 'Finish editing to refresh.';
    return undefined;
  }

  get blocked() {
    if (this.scene.lightingPreview?.activeId) return 'Exit lighting preview before refreshing reflections.';
    if (!this.node) return 'Enable the active probe and its placement.';
    const busy = this.busy;
    if (busy) return busy;
    if (!gpu.d) return 'Waiting for the graphics device.';
    if (this.scene.treeError) return this.scene.treeError;
    const environment = this.scene.environmentRuntime;
    if (environment && environment.status !== 'unassigned' && environment.status !== 'ready') {
      return environment.error ?? 'Waiting for the environment.';
    }
    return this.assets.get();
  }

  private invalidate() {
    this.revision++;
    if (this.status === 'Capturing') this.cancel();
    if (this.state.get() === 'Ready') runInAction(() => this.state.set('Stale'));
  }

  private checkOrigin() {
    if (!this.origin || !this.node) return;
    this.renderer.scene.updateTransforms();
    if (!comparer.shallow(this.origin, center(this.node))) this.cancel();
  }

  private readonly onReset = () => {
    this.generation++;
    this.origin = undefined;
    runInAction(() => {
      this.state.set('Needs capture');
      this.failure.set(undefined);
    });
  };

  cancel() {
    if (this.renderer.onProbeReset === this.onReset) this.renderer.clearProbe();
  }

  async refresh() {
    const node = this.node;
    if (this.disposed || !node || this.status === 'Capturing' || this.blocked || !this.scene.root) return;
    if (dependencies(this.scene.root).blocked) return;
    const props = node.sceneObject.components.ReflectionProbe as ReflectionProbeProps;
    this.renderer.scene.updateTransforms();
    const origin = this.origin = center(node);
    const generation = ++this.generation;
    const revision = this.revision;
    const current = () => generation === this.generation && revision === this.revision
      && this.node === node && !this.blocked && comparer.shallow(origin, center(node));
    runInAction(() => {
      this.failure.set(undefined);
      this.state.set('Capturing');
    });
    try {
      await this.renderer.refreshProbe(origin, current, probeSettings(props));
      if (generation !== this.generation) return;
      if (!current()) return this.cancel();
      runInAction(() => this.state.set('Ready'));
    } catch (error) {
      if (generation !== this.generation) return;
      this.cancel();
      if (error instanceof Error && error.name === 'AbortError') return;
      runInAction(() => {
        this.failure.set(error instanceof Error ? error.message : String(error));
        this.state.set('Failed');
      });
    }
  }

  dispose() {
    this.disposed = true;
    for (const stop of this.stops) stop();
    this.cancel();
    if (this.renderer.onProbeReset === this.onReset) {
      this.renderer.onProbeReset = this.renderer.onProbeContextChange = undefined;
    }
  }
}
