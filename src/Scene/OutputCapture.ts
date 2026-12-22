import { gpu } from '../Renderer/Gpu';
import type Renderer from '../Renderer/Renderer';
import { descendants, referenceFor, referenceKey } from './SceneObjectReference';
import { outputAssetWait } from './SceneProbeRuntime';
import type SceneNode from './Types/SceneNode';

function lighting(root: SceneNode) {
  const lights: Record<string, unknown> = {};
  for (const { node, address } of descendants(root, false)) {
    const light = node.lightDrawable;
    if (!light) continue;
    const p = light.props;
    lights[referenceKey(address)] = {
      enabled: light.enabled && node.renderNode.active, transform: Array.from(node.renderNode.transform),
      type: p.lightType, mode: p.lightingMode, color: [...p.color], temperatureK: p.temperatureK,
      useTemperature: p.useTemperature, illuminance: p.illuminance, luminousFlux: p.luminousFlux,
      sourceRadius: p.sourceRadius, attenuation: [p.constant, p.linear, p.quadratic],
      spot: [p.spotRange, p.spotInnerAngle, p.spotOuterAngle],
      shadows: [p.castShadows, p.pointCastShadows, p.pointShadowDistance, p.spotCastShadows],
    };
  }
  return lights;
}

function settings(renderer: Renderer, root: SceneNode, renderScale: number) {
  const scene = root.scene;
  const playback = renderer.playback;
  const view = renderer.sceneView;
  const camera = playback?.active ? playback.activeCamera : scene.defaultCameraNode;
  const address = camera && referenceFor(root, camera);
  if (!address || !camera?.cameraRuntime || !view.hasPose(camera.cameraRuntime)) {
    throw new Error('Choose an active Output camera.');
  }
  const env = renderer.environment;
  const preset = scene.lightingPresets.find(p => p.id === scene.lightingPreview.activeId);
  return {
    scene: scene.id, revision: scene.editRevision, camera: address,
    pose: Array.from(view.cameraToWorld), lens: view.captureLens(),
    time: playback?.active ? playback.time : 'Stopped',
    width: view.width, height: view.height, aspect: view.aspect[0], renderScale,
    antialiasing: 'None', colorSpace: 'display-p3',
    exposure: view.automaticExposure ? 'Automatic' : view.linearHDR ? 'Manual' : 'Legacy',
    compensationEV: Math.log2(view.exposureGain || 1), whiteBalanceK: view.whiteBalanceK,
    tint: view.tint, toneMapping: view.toneMapping,
    preset: preset ? { id: preset.id, name: preset.name, revision: scene.lightingPresetsRevision } : null,
    lights: lighting(root), pointShadowSlots: renderer.pointShadowSlotCount,
    environment: { ...scene.environmentPreview, revision: scene.environmentRevision,
      assetRevision: env?.assetRevision, status: env?.status, rotation: env?.rotation,
      intensity: env?.intensity, backgroundIntensity: env?.backgroundIntensity },
    reflections: { probe: scene.activeProbe, status: scene.probeRuntime?.status, bound: !!renderer.probeBinding },
    bake: { status: scene.indirectRuntime?.status, quality: scene.indirectRuntime?.quality,
      bound: !!renderer.indirectLighting },
  };
}

export type Metadata = ReturnType<typeof settings> & { actualEV: number, shaderSeconds: number };
export type Capture = { metadata: Metadata, image: Blob };

const framing = ['scene', 'camera', 'pose', 'lens', 'time', 'width', 'height', 'aspect', 'renderScale'] as const;

export function differences(a: Metadata, b: Metadata) {
  const changed = (key: keyof Metadata) => JSON.stringify(a[key]) !== JSON.stringify(b[key]);
  return {
    mismatches: framing.filter(changed),
    changes: (Object.keys(a) as (keyof Metadata)[]).filter(key => key !== 'shaderSeconds' && changed(key)),
  };
}

function waiting(root: SceneNode) {
  const scene = root.scene;
  if (scene.probeEditPending || scene.sceneHistoryPending) return 'Waiting for scene edits.';
  const env = scene.environmentRuntime;
  if (env?.status === 'error') throw new Error('Resolve the environment load error first.');
  if (env?.status === 'loading' || env?.status === 'waiting' || scene.probeRuntime?.status === 'Capturing'
    || ['Loading', 'Baking', 'Clearing'].includes(scene.indirectRuntime?.status ?? '')) {
    return 'Waiting for lighting.';
  }
  return outputAssetWait(root);
}

// The canvas must be copied synchronously inside the submission callback, before
// the browser presents its swap texture. Only the final candidate needs pixels.
export function captureOutput(renderer: Renderer, root: SceneNode, scale: number, signal: AbortSignal,
  requestedWidth?: number) {
  return new Promise<Capture>((resolve, reject) => {
    signal.throwIfAborted();
    const device = gpu.device;
    const source = renderer.context?.canvas;
    if (!source) throw new Error('Output is unavailable.');
    if (renderer.playback?.outputCameraStatus !== 'resolved') throw new Error('Choose an active Output camera.');
    const restore = requestedWidth === undefined ? undefined : renderer.sizeOutputCapture(requestedWidth);
    const { width, height } = source;
    const work = new AbortController();
    let scratch: HTMLCanvasElement | undefined;
    let busy = false;
    let previous = '';
    let sample = 0;
    let sampledAt = 0;
    let reason = 'Waiting for a completed Output frame.';
    const timeout = setTimeout(() => fail(new Error(reason + ' Try capturing again.')), 30000);
    const cancel = () => fail(new Error('Capture cancelled.'));
    const off = gpu.onDeviceInvalidated(lost => {
      if (device === lost) fail(new Error('Graphics device lost. Try capturing again.'));
    });
    const remove = renderer.addFrameListener(() => {
      if (!busy) void frame().catch(fail);
    });
    signal.addEventListener('abort', cancel);

    function cleanup() {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      off();
      remove();
      work.abort();
      restore?.();
      if (scratch) scratch.width = scratch.height = 0;
    }
    function fail(error: unknown) {
      if (work.signal.aborted) return;
      cleanup();
      reject(error);
    }
    async function frame() {
      if (root.scene.root !== root || renderer.viewMode !== 'output' || renderer.context?.canvas !== source
        || source?.width !== width || source.height !== height) throw new Error('Output changed. Recapture this shot.');
      const playback = renderer.playback;
      if (playback?.playing || playback?.solo) throw new Error('Pause playback and close animation preview first.');
      const now = performance.now();
      if (sample && now - sampledAt < 250) return;
      const pending = playback?.catchingUp ? 'Waiting for playback.' : waiting(root);
      if (pending) {
        reason = pending;
        previous = '';
        return;
      }
      const data = settings(renderer, root, restore ? 1 : scale);
      const signature = JSON.stringify(data);
      if (signature !== previous) {
        reason = 'Waiting for a stable frame.';
        previous = signature;
        sample = 0;
        return;
      }
      const automatic = renderer.sceneView.automaticExposure;
      busy = true;
      const shaderSeconds = renderer.timeBuffer[0];
      const gain = renderer.sceneView.exposureGain || 1;
      if (!automatic || sample) {
        scratch ??= document.createElement('canvas');
        scratch.width = width;
        scratch.height = height;
        const context = scratch.getContext('2d', { colorSpace: 'display-p3' });
        if (!context) throw new Error('Cannot copy the Output frame.');
        context.drawImage(source, 0, 0);
      }
      const meter = automatic ? await renderer.readOutputMeter(work.signal) : 1;
      if (work.signal.aborted) return;
      if (automatic && (!sample || Math.abs(Math.log2(meter / sample)) > 0.001)) {
        sample = meter;
        sampledAt = now;
        reason = 'Waiting for automatic exposure to settle.';
        busy = false;
        return;
      }
      const actualEV = automatic ? Math.max(-16, Math.min(16, Math.log2(gain * meter))) : Math.log2(gain);
      scratch!.toBlob(image => {
        if (work.signal.aborted) return;
        if (!image) return fail(new Error('PNG encoding failed.'));
        cleanup();
        resolve({ image, metadata: { ...data, actualEV, shaderSeconds } });
      }, 'image/png');
    }
  });
}
