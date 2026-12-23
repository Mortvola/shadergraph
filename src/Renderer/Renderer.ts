import type SceneNode from '../Scene/Types/SceneNode';
import type { IndirectBake } from './Indirect/Bake';
import { IndirectRuntime } from './Indirect/Runtime';
import { probeProperties } from '../Properties/Components';
import type { ProbeSettings } from './Properties/ReflectionProbeProps';
import { ProbeBox } from './RenderPasses/ProbeLighting';
import type { EnvironmentBuild } from '../Environment/EnvironmentMemory';
import ProbeResources from '../Environment/ProbeResources';
import { captureFaces, filterProbe, probeResidentBytes, type ProbeBinding } from './ProbeCapture';
import type SceneEnvironmentRuntime from '../Environment/SceneEnvironmentRuntime';
import type Playback from '../Animation/Playback';

import type { Vec4 } from 'wgpu-matrix';
import { mat4, quat, vec4 } from 'wgpu-matrix';
import {
  makeShaderDataDefinitions,
  makeStructuredView,
} from 'webgpu-utils';
import EditorCamera from './Camera';
import type CameraRuntime from './CameraRuntime';
import { CameraUniforms, RenderView, SubmittedView } from './RenderView';
import { degToRad } from './Math';
import RenderNode from './Drawables/SceneNodes/RenderNode';
import DeferredRenderPass from './RenderPasses/DeferredRenderPass';
import DirectionalShadowPass, { getDisabledShadowBindings } from './RenderPasses/DirectionalShadowPass';
import PointShadowPass from './RenderPasses/PointShadowPass';
import SpotShadowPass, { getDisabledSpotShadowBindings, type SpotShadowLight } from './RenderPasses/SpotShadowPass';
import { defaultPointShadowSlotCount, pointShadowMapBindings, type PointShadowSlotCount } from './PointShadowSettings';
import ShadowDepthPass from './RenderPasses/ShadowDepthPass';
import type Light from './Drawables/Light';
import DrawableComponent from './Drawables/DrawableComponent';
import type { RendererInterface, RenderNodeInterface, LightPropsInterface } from './Types';
import LightBuffer from './LightBuffer';
import { maxDirectionalLights, maxPointLights, maxSpotLights } from './shaders/lights';
import { gpu } from './Gpu';
import GpuTiming, { type GpuTimingSample } from './GpuTiming';
import { bindGroups } from './BindGroups';
import { CustomShaderPipelineError, pipelineManager } from './Pipelines/PipelineManager';
import ForwardRenderPass from './RenderPasses/ForwardRenderPass';
import BloomPass, { createTexture } from './RenderPasses/BloomPass';
import { outputFormat, positionFormat } from './RenderSettings';
import RenderPass2D from './RenderPasses/RenderPass2D';
import SceneGraph2D from './SceneGraph2d';
import TransparentRenderPass2D from './RenderPasses/TransparentRenderPass2D';
import OutlinePass from './RenderPasses/OutlinePass';
import { isDrawableComponent } from './Drawables/SceneNodes/utils';
import Mesh from './Drawables/Mesh';
import { plane } from './Drawables/Shapes/plane';
import { circles } from './shaders/circles';
import type RangeCircle from './Drawables/RangeCircle';
import SceneGraph from './Drawables/SceneNodes/SceneGraph';
import DecalPass from './RenderPasses/DecalPass';
import CombinePass from './RenderPasses/CombinePass';
import { observable, runInAction } from 'mobx';
import Clock from './Clock';
import { litDescriptor } from './shaders/descriptors/LitDescriptor';

const requestPostAnimationFrame = (task: (timestamp: number) => void) => {
  requestAnimationFrame((timestamp: number) => {
    setTimeout(() => {
      task(timestamp);
    }, 0);
  });
};

const circlesDefs = makeShaderDataDefinitions(circles);
const circlesStructure = makeStructuredView(circlesDefs.structs.Circles);

export type ViewMode = 'scene' | 'camera' | 'output';

type ViewCamera = Pick<CameraRuntime, 'active' | 'prepareView' | 'cameraToWorld' | 'poseRevision'>;

type BindGroup = {
  bindGroup: GPUBindGroup,
  buffer: GPUBuffer[],
}

class Renderer implements RendererInterface {
  frameBindGroup: BindGroup | null = null;
  private readonly lightBuffer = new LightBuffer();

  render = true;

  clock = new Clock();
  private globalEnvironment?: SceneEnvironmentRuntime;
  private probe?: ProbeResources<ProbeBinding>;

  private probeBox?: ProbeBox;
  onProbeReset?: () => void;
  onProbeContextChange?: () => void;

  get environment() { return this.globalEnvironment; }
  set environment(value: SceneEnvironmentRuntime | undefined) {
    if (this.globalEnvironment === value) return;
    this.clearProbe();
    this.globalEnvironment = value;
  }

  private indirect?: { runtime: IndirectRuntime; variants: GPURenderPipeline[]; unsubscribe: () => void };
  private indirectRevision = 0;

  get indirectLighting() { return this.indirect?.runtime; }

  // Only an active bake or saved result needs a runtime dependency check.
  onIndirectFrame?: () => boolean;

  async setIndirectLighting(root: SceneNode, bake: IndirectBake, maps = true,
    publication?: { current(): boolean; save?(): Promise<void> }) {
    const revision = ++this.indirectRevision;
    const device = gpu.device;
    const combine = this.combinePass;
    if (!this.context || !combine || root.renderNode.sceneGraph !== this.scene) {
      throw new Error('Draw the active scene before binding indirect lighting');
    }
    const runtime = await IndirectRuntime.prepare(device, root, bake, maps);
    try {
      const variants = await combine.prepareIndirect(runtime.layout);
      const current = () => revision === this.indirectRevision && gpu.d === device
        && root.renderNode.sceneGraph === this.scene && runtime.current() && (publication?.current() ?? true);
      if (!current()) return false;
      if (publication?.save) {
        await publication.save();
        if (!current()) return false;
      }
      this.clearIndirectLighting();
      const unsubscribe = gpu.onDeviceInvalidated(() => this.clearIndirectLighting());
      this.indirect = { runtime, variants, unsubscribe };
      return true;
    } finally {
      if (this.indirect?.runtime !== runtime) runtime.destroy();
    }
  }

  clearIndirectLighting() {
    this.indirectRevision++;
    this.indirect?.unsubscribe();
    this.indirect?.runtime.destroy();
    this.indirect = undefined;
  }

  get probeBinding() { return this.probe?.binding; }

  clearProbe() {
    this.probeBox = undefined;
    this.probe?.clear();
    this.onProbeReset?.();
  }

  private session?: Playback;
  private mode: ViewMode = 'scene';
  private preview?: ViewCamera;

  get previewCamera() { return this.preview; }
  set previewCamera(camera: ViewCamera | undefined) {
    if (camera === this.preview) return;
    this.preview = camera;
    if (this.mode === 'camera') this.invalidateView();
  }

  private get viewCamera() {
    return this.mode === 'camera' ? this.preview : this.playback?.outputCameraRuntime;
  }

  readonly sceneView = new RenderView();
  private viewGeneration = 0;
  private outputAspect?: number;
  private resizeViewport?: () => void;

  get playback() { return this.session; }
  set playback(value: Playback | undefined) {
    if (this.session === value) return;
    this.camera.stopMovement();
    this.session = value;
    this.onProbeContextChange?.();
    this.invalidateView();
  }

  get viewMode() { return this.mode; }
  set viewMode(value: ViewMode) {
    if (this.mode === value) return;
    if (this.mode === 'scene') this.camera.stopMovement();
    this.mode = value;
    this.invalidateView();
    this.resizeViewport?.();
  }

  private invalidateView() {
    this.viewGeneration++;
    this.submitted.valid = false;
    this.sceneView.releasePose();
  }

  private previousFrame?: number;
  private synchronized = false;

  startFpsTime: number | null = null;

  framesRendered = 0;

  onFpsChange?: (fps: number) => void;

  private gpuTiming?: GpuTiming;

  get supportsGpuTiming() {
    return gpu.device.features.has('timestamp-query');
  }

  startGpuTiming(onSample: (sample: GpuTimingSample | null) => void) {
    if (!this.supportsGpuTiming) return;

    this.gpuTiming?.dispose();
    const timing = new GpuTiming(gpu.device, pointShadowMapBindings.length, onSample);
    this.gpuTiming = timing;
    return () => {
      timing.dispose();
      if (this.gpuTiming === timing) this.gpuTiming = undefined;
    };
  }

  private readonly frameListeners = new Set<(view: SubmittedView) => void>();

  // Render at the requested resolution with the existing camera projection and
  // CSS frame. Let the viewport recompute the live size on every exit path.
  sizeOutputCapture(width: number) {
    const canvas = this.context?.canvas;
    const restore = this.resizeViewport;
    if (!canvas || !restore || !this.outputAspect || this.mode !== 'output') {
      throw new Error('Wait for the Output viewport.');
    }
    const height = Math.max(1, Math.round(width / this.outputAspect));
    const limit = gpu.device.limits.maxTextureDimension2D;
    if (!Number.isSafeInteger(width) || width < 1 || width > limit || height > limit) {
      throw new Error('Enter a positive whole pixel width. Both dimensions must fit within ' + limit + ' px.');
    }
    this.viewGeneration++;
    canvas.width = width;
    canvas.height = height;
    return () => {
      if (this.context?.canvas === canvas && gpu.d) restore();
    };
  }

  readOutputMeter(signal: AbortSignal) {
    if (!this.bloomPass || this.mode !== 'output') throw new Error('Output is unavailable.');
    return this.bloomPass.readGain(signal);
  }

  addFrameListener(listener: (view: SubmittedView) => void): () => void {
    this.frameListeners.add(listener);
    return () => { this.frameListeners.delete(listener); };
  }

  readonly camera = new EditorCamera();
  readonly view = new RenderView();
  private readonly submitted = new SubmittedView();
  private readonly cameraUniforms = new CameraUniforms();

  context: GPUCanvasContext | null = null;

  albedoTextureView: GPUTextureView | null = null;

  decalView: GPUTextureView | null = null;

  positionTextureView: GPUTextureView | null = null;

  scratchTextureView: GPUTextureView | null = null;

  screenTextureView: GPUTextureView | null = null;

  depthTextureView: GPUTextureView | null = null;

  renderedDimensions: [number, number] = [0, 0];

  scene = new SceneGraph();

  private readonly particlePipelineErrors = new WeakSet<object>();

  scene2d = new SceneGraph2D();

  decalPass: DecalPass | null = null;

  deferredRenderPass: DeferredRenderPass | null = null;

  combinePass: CombinePass | null = null;

  private readonly directionalShadows?: DirectionalShadowPass;
  private readonly pointShadowDepthPass?: ShadowDepthPass;
  private readonly spotShadows?: SpotShadowPass;

  @observable.ref
  private accessor spotShadowOwner: Light | undefined;

  private readonly pointShadows: PointShadowPass[] = [];

  pointShadowSlotCount: PointShadowSlotCount = defaultPointShadowSlotCount;

  @observable.ref
  private accessor pointShadowOwners: readonly (Light | undefined)[] = [];

  directionalShadowDistance = 60;

  fitShadowCascadesToView = true;

  unlitRenderPass: ForwardRenderPass | null = new ForwardRenderPass('Unlit Render Pass');

  transparentPass: ForwardRenderPass | null = new ForwardRenderPass('Transparent Render Pass');

  renderPass2D = new RenderPass2D();

  transparentRenderPass2D = new TransparentRenderPass2D();

  bloomPass: BloomPass | null = null;

  outlinePass: OutlinePass | null = null;

  private outlineNode: RenderNodeInterface | null = null;

  lights: Light[] = [];

  circles: RangeCircle[] = [];

  private emptyCircles?: GPUBuffer;
  timeBuffer = new Float32Array(1)

  debugView = false;

  previewCheckerboard = false;

  showShadowCascades = false;

  constructor(frameBindGroupLayout: GPUBindGroupLayout, private readonly floor?: RenderNode) {
    this.createCameraBindGroups(frameBindGroupLayout);

    if (floor) {
      const depthPass = new ShadowDepthPass();
      this.directionalShadows = new DirectionalShadowPass(depthPass);
      this.pointShadowDepthPass = depthPass;
      this.spotShadows = new SpotShadowPass(depthPass);
      this.updatePointShadowPool();
      this.scene.addNode(floor);
    }

    // let lightNode = new SceneNode();
    // lightNode.translate[0] = 0;
    // lightNode.translate[1] = 3;
    // lightNode.translate[2] = 0;
    // lightNode.addComponent(new Light());
    // this.scene.addNode(lightNode);

    // let lightNode = new SceneNode();
    // lightNode.translate[0] = 15;
    // lightNode.translate[1] = 4;
    // lightNode.translate[2] = -15;
    // lightNode.addComponent(new Light());
    // this.scene.addNode(lightNode)

    // lightNode = new SceneNode();
    // lightNode.translate[0] = -15;
    // lightNode.translate[1] = 5;
    // lightNode.translate[2] = -15;
    // lightNode.addComponent(new Light());
    // this.scene.addNode(lightNode)

    this.scene.updateTransforms();
  }

  static async create(withFloor = true) {
    await gpu.ready();
    await pipelineManager.ready();

    let floor: RenderNode | undefined = undefined;

    if (withFloor) {
      const quad = await Mesh.create(plane(50, 50), 0)
      floor = new RenderNode();
      const component = await DrawableComponent.create(quad, { shaderDescriptor: litDescriptor })
      floor.addComponent(component)
      floor.addPostTransform(mat4.fromQuat(quat.fromEuler(degToRad(270), 0, 0, 'xyz')))
    }

    return new Renderer(bindGroups.getBindGroupLayout0(), floor);
  }

  setCanvas(canvas: HTMLCanvasElement, resizeViewport?: () => void) {
    this.invalidateView();
    this.outputAspect = undefined;
    this.resizeViewport = resizeViewport;
    this.resizeViewport?.();
    if (this.context) {
      this.clearProbe();
      this.clearIndirectLighting();
      this.invalidateLocalShadows();
      this.scene.clearOverflow();
      this.context.unconfigure();
    }

    this.context = canvas.getContext('webgpu');

    if (!this.context) {
      throw new Error('context is null');
    }

    this.context.configure({
      device: gpu.device,
      format: outputFormat,
      alphaMode: 'premultiplied',
      colorSpace: 'display-p3',
    });

    this.editorView();

    this.scene2d.setCanvasDimensions(canvas.width, canvas.height);
  }

  setViewportPixelSize(width: number, height: number, outputAspect?: number) {
    this.viewGeneration++;
    this.submitted.valid = false;
    this.outputAspect = outputAspect;
    this.view.setViewportPixelSize(width, height);
  }

  clearCanvas(canvas: HTMLCanvasElement): void {
    if (this.context?.canvas === canvas) {
      this.invalidateView();
      this.clearProbe();
      this.clearIndirectLighting();
      this.invalidateLocalShadows();
      this.scene.clearOverflow();
      this.context.unconfigure();
      this.context = null;
      this.resizeViewport = undefined;
      this.outputAspect = undefined;
      this.view.clearViewportPixelSize();
      this.bloomPass?.destroy();
      this.renderedDimensions = [0, 0];
      this.bloomPass = null;
      this.outlinePass?.destroy();
      this.outlinePass = null;
    }
  }

  createCameraBindGroups(frameBindGroupLayout: GPUBindGroupLayout) {
    this.frameBindGroup = this.createFrameBuffers(frameBindGroupLayout);
  }

  private createFrameBuffers(frameBindGroupLayout: GPUBindGroupLayout, build?: EnvironmentBuild): BindGroup {
    const buffer = (descriptor: GPUBufferDescriptor) => build
      ? build.allocate(descriptor.size, 'temporary', () => build.device.createBuffer(descriptor))
      : gpu.device.createBuffer(descriptor);
    const matrixBufferSize = 16 * Float32Array.BYTES_PER_ELEMENT;

    const projectionTransformBuffer = buffer({
      label: 'projection Matrix',
      size: matrixBufferSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const worldToCameraBuffer = buffer({
      label: 'view Matrix',
      size: matrixBufferSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const cameraToWorldBuffer = buffer({
      label: 'inverse view Matrix',
      size: matrixBufferSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const cameraPosBuffer = buffer({
      label: 'camera position',
      size: 4 * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const aspectRatioBuffer = buffer({
      label: 'aspect ratio',
      size: 1 * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const lightsBuffer = buffer({
      label: 'lights',
      size: this.lightBuffer.structure.arrayBuffer.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    const circlesBuffer = buffer({
      label: 'circles',
      size: circlesStructure.arrayBuffer.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    const timeBuffer = buffer({
      label: 'time',
      size: 1 * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const frameBindGroup = gpu.device.createBindGroup({
      label: 'frame',
      layout: frameBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: projectionTransformBuffer }},
        { binding: 1, resource: { buffer: worldToCameraBuffer }},
        { binding: 2, resource: { buffer: cameraToWorldBuffer }},
        { binding: 3, resource: { buffer: cameraPosBuffer }},
        { binding: 4, resource: { buffer: aspectRatioBuffer }},
        { binding: 5, resource: { buffer: lightsBuffer }},
        { binding: 6, resource: { buffer: circlesBuffer }},
        { binding: 7, resource: { buffer: timeBuffer }},
      ],
    });

    return {
      bindGroup: frameBindGroup,
      buffer: [
          projectionTransformBuffer,
          worldToCameraBuffer,
          cameraToWorldBuffer,
          cameraPosBuffer,
          aspectRatioBuffer,
          lightsBuffer,
          circlesBuffer,
          timeBuffer,
      ],
    }
  }

  addSceneNode(node: RenderNodeInterface) {
    this.scene.addNode(node);
  }

  removeSceneNode(node: RenderNodeInterface, keepBatches = false) {
    this.invalidateView();
    this.clearIndirectLighting();
    this.scene.removeNode(node, keepBatches);
  }

  renderWithoutCanvas = true;

  updateFrame = async (timestamp: number) => {
    if (this.render && (this.context || this.renderWithoutCanvas)) {
      if (timestamp !== this.previousFrame) {
        const wallDelta = (timestamp - (this.previousFrame ?? timestamp)) / 1000;
        this.previousFrame = timestamp;
        if (this.startFpsTime === null) {
          this.startFpsTime = timestamp;
        }

        // Update the fps display every second.
        const fpsElapsedTime = timestamp - this.startFpsTime;

        // Update frames per second
        if (fpsElapsedTime > 1000) {
          const fps = this.framesRendered / (fpsElapsedTime * 0.001);
          if (this.onFpsChange) {
            this.onFpsChange(fps);
          }
          this.framesRendered = 0;
          this.startFpsTime = timestamp;
        }

        await this.renderFrame(timestamp, Math.min(0.1, wallDelta));
      }

      requestPostAnimationFrame(this.updateFrame);
    } else {
      this.started = false;
    }
  };

  // Run one simulation frame independently of the animation-frame scheduler.
  async renderFrame(timestamp: number, wallDelta: number) {
    const generation = this.viewGeneration;
    const playback = this.playback;
    this.clock.update(timestamp);
    if (playback && (playback.active || playback.solo)) {
      this.synchronized = true;
      await playback.frame(timestamp, this.scene, this.simulateParticles);
    } else {
      if (this.synchronized) {
        for (const ps of this.scene.particleSystems) ps.resetSimulation();
        this.synchronized = false;
      }
      this.scene.updateTransforms();
      this.simulateParticles(this.clock.timestamp);
    }

    if (generation !== this.viewGeneration) return;
    const view = this.resolveView(timestamp, wallDelta);
    if (!view) return;
    if (this.scene.particleSystems.size) {
      await this.presentParticles(view);
      if (!this.isCurrentView(view, generation)) return;
    }
    if (this.context) {
      await this.drawScene(timestamp, view);
      this.framesRendered += 1;
    }
  }

  private readonly simulateParticles = (ms: number) => {
    for (const ps of this.scene.particleSystems) ps.simulate(ms);
  };

  private resolveView(timestamp?: number, wallDelta = 0) {
    if (this.mode === 'scene') {
      if (timestamp === undefined) return this.editorView();
      this.camera.updatePosition(wallDelta, timestamp);
      this.view.setPose(this.camera);
      return this.view;
    }
    const camera = this.viewCamera;
    if (camera?.prepareView(this.sceneView)) return this.sceneView;
    this.submitted.valid = false;
    this.sceneView.releasePose();
    return undefined;
  }

  private isCurrentView(view: RenderView, generation: number) {
    if (generation !== this.viewGeneration) return false;
    if (view !== this.sceneView) return true;
    const camera = this.viewCamera;
    return !!camera?.active && view.hasPose(camera);
  }

  private async presentParticles(view: RenderView) {
    await Promise.all(Array.from(this.scene.particleSystems, async ps => {
      try {
        await ps.present(view);
        this.particlePipelineErrors.delete(ps);
      } catch (error) {
        if (!(error instanceof CustomShaderPipelineError)) throw error;
        if (!this.particlePipelineErrors.has(ps)) {
          this.particlePipelineErrors.add(ps);
          console.error('Could not render a particle system because its pipeline failed.', error);
        }
      }
    }));
  }

  started = false;

  start(): void {
    if (!this.started) {
      this.started = true;
      requestPostAnimationFrame(this.updateFrame);
    }
  }

  stop(): void {
    this.render = false;
  }

  matchEditorView(source: RenderView) {
    if (this.mode !== 'scene') return;
    const lens = source.captureLens();
    this.camera.matchPose(source);
    this.view.lens.matchLens(lens);
    this.view.setPose(this.camera);
    this.invalidateView();
  }

  private editorView() {
    this.camera.updatePose();
    this.view.setPose(this.camera);
    return this.view;
  }

  private uploadLights(view: RenderView, buffer: LightBuffer, target: GPUBuffer, capture: boolean) {
    const { worldToCamera } = view;

    const lights = this.scene.getLights();
    const directionalLights = lights.filter(light => light.props.lightType === 'directional')
      .slice(0, maxDirectionalLights);
    const shadowDirectionalIndex = this.directionalShadows
      ? directionalLights.findIndex((light) => light.props.castShadows)
      : -1;
    const shadowDirection = directionalLights[shadowDirectionalIndex]?.directionToLight;
    const pointLights = lights.filter((light) => light.props.lightType === 'point').slice(0, maxPointLights);
    const spotLights = lights.filter((light) => light.props.lightType === 'spot').slice(0, maxSpotLights);

    if (!capture) this.updatePointShadowPool();
    const pointOwners = this.assignPointShadowSlots(pointLights, capture);
    const pointShadowLights = pointOwners.map((light) => light && ({
      name: light.renderNode?.name,
      position: light.worldPosition,
      distance: Math.fround(light.props.pointShadowDistance),
    }));

    const spotOwner = this.assignSpotShadowSlot(spotLights, capture);
    const spotShadowLight = spotOwner && {
      name: spotOwner.renderNode?.name,
      position: spotOwner.worldPosition,
      directionToLight: spotOwner.directionToLight,
      range: Math.fround(spotOwner.props.spotRange),
      outerAngle: Math.fround(spotOwner.props.spotOuterAngle),
    };

    buffer.structure.set({
      numDirectional: directionalLights.length,
      shadowDirectionalIndex,
      directional: directionalLights.map((light) => ({
        direction: vec4.transformMat4(light.directionToLight, worldToCamera),
        color: light.renderColor,
      })),
      numPointLights: pointLights.length,
      pointLights: pointLights.map((light) => {
        const lighting = light.lighting;
        return {
          position: vec4.transformMat4(light.worldPosition, worldToCamera),
          color: lighting.color,
          radiusSquared: lighting.radiusSquared,
          attConstant: light.props.constant,
          attLinear: light.props.linear,
          attQuadratic: light.props.quadratic,
          shadowSlot: pointOwners.indexOf(light),
          shadowDistance: Math.fround(light.props.pointShadowDistance),
        };
      }),
      numSpotLights: spotLights.length,
      shadowSpotIndex: spotOwner ? spotLights.indexOf(spotOwner) : -1,
      spotLights: spotLights.map((light) => {
        const lighting = light.lighting;
        return {
          position: vec4.transformMat4(light.worldPosition, worldToCamera),
          directionToLight: vec4.normalize(vec4.transformMat4(light.directionToLight, worldToCamera)),
          color: lighting.color,
          range: light.props.spotRange,
          radiusSquared: lighting.radiusSquared,
          innerCosine: lighting.innerCosine,
          outerCosine: lighting.outerCosine,
        };
      }),
    });

    buffer.upload(gpu.device.queue, target);

    return { shadowDirection, pointShadowLights, spotShadowLight };
  }

  updateProbeSettings(settings: ProbeSettings) {
    this.probeBox?.update(settings);
  }

  // Snapshot renderer inputs and scene revision checks before enqueueing,
  // since global preparation may still be running.
  refreshProbe(position: readonly number[], isCurrent: () => boolean, settings = probeProperties.decode()) {
    const origin = Object.freeze([...position]);
    const current = this.probeGuard(isCurrent);
    const box = this.probeBox = new ProbeBox(origin, settings);
    this.probe ??= new ProbeResources();
    return this.probe.refresh(gpu, probeResidentBytes, current, async build => {
      const { cube, combine } = await this.encodeProbeFaces(build, origin, current);
      return filterProbe(build, cube, origin, combine, box, current);
    });
  }

  private probeGuard(isCurrent: () => boolean) {
    const environment = this.environment;
    const binding = environment?.binding;
    const rotation = environment?.rotation;
    const intensity = environment?.intensity;
    const generation = this.viewGeneration;
    const shadows = this.pointShadows.slice();
    return () => isCurrent() && generation === this.viewGeneration && !this.playback?.active
      && this.environment === environment && environment?.binding === binding
      && environment?.rotation === rotation && environment?.intensity === intensity
      && shadows.length === this.pointShadows.length && shadows.every((pass, i) => pass === this.pointShadows[i]);
  }

  async captureProbeFaces(build: EnvironmentBuild, origin: readonly number[], isCurrent: () => boolean) {
    return (await this.encodeProbeFaces(build, origin, this.probeGuard(isCurrent))).cube;
  }

  private async encodeProbeFaces(build: EnvironmentBuild, origin: readonly number[], isCurrent: () => boolean) {
    const environment = this.environment;
    const shadows = this.pointShadows.slice();
    const lights = new LightBuffer();
    const capture = captureFaces(build, origin, {
      scene: this.scene, floor: this.floor, binding: environment?.binding,
      time: this.playback?.shaderTime ?? this.timeBuffer[0],
      isCurrent,
      // Three matrices, camera position, aspect, time and both storage buffers.
      frameBytes: (3 * 16 + 4 + 2) * Float32Array.BYTES_PER_ELEMENT
        + lights.structure.arrayBuffer.byteLength + circlesStructure.arrayBuffer.byteLength,
      frame: () => this.createFrameBuffers(bindGroups.getBindGroupLayout0(), build),
      combine: (albedo, position, normal, decal) => new CombinePass(albedo, position, normal, decal,
        this.directionalShadows?.bindings ?? getDisabledShadowBindings(), shadows.map(pass => pass.view),
        this.spotShadows?.bindings ?? getDisabledSpotShadowBindings(), true),
      light: (view, target, encoder, casters, position) => {
        environment?.flush();
        const { shadowDirection, pointShadowLights, spotShadowLight } = this.uploadLights(view, lights, target, true);
        if (shadowDirection) this.directionalShadows?.render(encoder, casters, view.lens.matrix, view.cameraToWorld,
          shadowDirection, view.lens.near, Math.min(view.lens.far, this.directionalShadowDistance),
          this.fitShadowCascadesToView ? { view: position, width: view.width, height: view.height } : undefined);
        pointShadowLights.forEach((light, i) => {
          if (light) shadows[i].render(encoder, casters, light.position, light.distance);
        });
        if (spotShadowLight) this.spotShadows?.render(encoder, casters, spotShadowLight);
      },
    });
    try {
      return await capture;
    } catch (error) {
      // A failed face can abandon encoded depth commands before submission.
      for (const pass of shadows) pass.invalidate();
      this.spotShadows?.invalidate();
      throw error;
    }
  }

  private uploadCircles(circleBuffer: GPUBuffer) {
    const circles = this.mode === 'scene' ? this.scene.getRangeCircles() : [];

    if (circles.length || this.emptyCircles !== circleBuffer) {
      circlesStructure.set({
        numCircles: circles.length,
        circles: circles.map(c => ({
          position: vec4.transformMat4(vec4.create(0, 0, 0, 1), c.transform),
          color: c.color,
          radius: c.radius,
          thickness: c.thickness,
        })),
      });
      // Only the count is consumed when the final editor overlay disappears.
      gpu.device.queue.writeBuffer(circleBuffer, 0, circlesStructure.arrayBuffer, 0,
        circles.length ? circlesStructure.arrayBuffer.byteLength : 4);
      this.emptyCircles = circles.length ? undefined : circleBuffer;
    }
  }

  async drawScene(timestamp: number, view = this.resolveView()) {
    const generation = this.viewGeneration;
    const context = this.context;
    if (!context || !view) {
      return;
    }

    if (!this.frameBindGroup) {
      throw new Error('uniformBuffer is not set');
    }

    if (context.canvas.width !== this.renderedDimensions[0]
      || context.canvas.height !== this.renderedDimensions[1]
    ) {
      this.scene2d.setCanvasDimensions(context.canvas.width, context.canvas.height);

      const depthTexture = gpu.device.createTexture({
        size: { width: context.canvas.width, height: context.canvas.height },
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });

      this.depthTextureView = depthTexture.createView();

      this.albedoTextureView = createTexture(context).createView()
      this.positionTextureView = createTexture(context, positionFormat).createView();
      this.scratchTextureView = createTexture(context).createView();
      this.decalView = createTexture(context).createView()

      this.deferredRenderPass = new DeferredRenderPass();

      this.decalPass = new DecalPass(this.positionTextureView)

      this.combinePass = new CombinePass(
        this.albedoTextureView, this.positionTextureView, this.scratchTextureView, this.decalView,
        this.directionalShadows?.bindings ?? getDisabledShadowBindings(),
        this.pointShadows.map((pass) => pass.view),
        this.spotShadows?.bindings ?? getDisabledSpotShadowBindings(),
      );

      this.screenTextureView = createTexture(context).createView();

      this.bloomPass?.destroy();
      this.bloomPass = new BloomPass(context, this.screenTextureView, this.scratchTextureView);

      this.outlinePass?.destroy();
      this.outlinePass = null;

      this.renderedDimensions = [context.canvas.width, context.canvas.height];
    }

    // Fixed output framing is independent of integer backing-store rounding.
    view.update(context.canvas.width, context.canvas.height, view === this.sceneView ? this.outputAspect : undefined);
    this.cameraUniforms.upload(gpu.device.queue, this.frameBindGroup.buffer, view);
    const { shadowDirection, pointShadowLights, spotShadowLight } = this.uploadLights(
      view, this.lightBuffer, this.frameBindGroup.buffer[5], false,
    );

    this.uploadCircles(this.frameBindGroup.buffer[6]);

    this.timeBuffer[0] = this.playback?.shaderTime ?? timestamp / 1000.0;

    gpu.device.queue.writeBuffer(this.frameBindGroup.buffer[7], 0, this.timeBuffer);

    await this.scene2d.updateLayout();

    if (this.context === context && this.isCurrentView(view, generation)
      && context.canvas.width === this.renderedDimensions[0]
      && context.canvas.height === this.renderedDimensions[1]) {
      try {
        const outline = this.scene.addInstanceInfo(this, this.mode === 'scene' ? undefined : this.floor,
          this.mode === 'output' ? null : this.outlineNode);
        this.submitRenderPasses(view, shadowDirection, pointShadowLights, spotShadowLight, outline, timestamp);
      } catch (error) {
        // An abandoned encoder did not publish exposure history or cached depths.
        if (view.automaticExposure) view.exposureRevision++;
        this.invalidateLocalShadows();
        throw error;
      } finally {
        this.deferredRenderPass?.discardPending();
        this.decalPass?.discardPending();
        this.unlitRenderPass?.discardPending();
        this.transparentPass?.discardPending();
        this.scene.finishInstances();
      }

      if (this.frameListeners.size) {
        this.submitted.capture(view, this.outputAspect);
        for (const listener of this.frameListeners) {
          listener(this.submitted);
        }
      }
    }
  }

  // Note: do not place any awaits in the method as it can cause microtasks to execute
  // which can impact the rendering process.
  private submitRenderPasses(
    view: RenderView,
    shadowDirection: Vec4 | undefined,
    pointShadowLights: readonly ({ name: string | undefined; position: Vec4; distance: number } | undefined)[],
    spotShadowLight: SpotShadowLight | undefined,
    outlineComponent: ReturnType<SceneGraph['addInstanceInfo']>,
    timestamp: number,
  ) {
    if (this.context && this.frameBindGroup) {
      this.environment?.flush();
      const commandEncoder = gpu.device.createCommandEncoder();
      const canvasTexture = this.context.getCurrentTexture();
      const canvasView = canvasTexture.createView();
      const timing = this.gpuTiming;
      const timedFrame = timing?.beginFrame(canvasTexture.width, canvasTexture.height);

      const shadows = shadowDirection && this.directionalShadows;
      const shadowCasters = shadows || spotShadowLight || pointShadowLights.some(Boolean)
        ? this.deferredRenderPass!.getShadowCasters() : undefined;
      const needsCoatDecoder = this.deferredRenderPass!.needsCoatDecoder;
      this.deferredRenderPass!.render(
        this.albedoTextureView!,
        this.positionTextureView!,
        this.scratchTextureView!,
        this.depthTextureView!,
        commandEncoder,
        this.frameBindGroup.bindGroup,
        timedFrame?.recordPass('Geometry'),
      );

      if (this.mode === 'scene' && this.debugView) {
        this.decalPass!.render(
          canvasView, this.depthTextureView!, commandEncoder,
          this.frameBindGroup.bindGroup, timedFrame?.recordPass('Decals'),
        );
      }
      else {
        if (shadows && shadowCasters && shadowDirection) {
          shadows.render(
            commandEncoder, shadowCasters, view.lens.matrix, view.cameraToWorld, shadowDirection,
            view.lens.near, Math.min(view.lens.far, this.directionalShadowDistance),
            this.fitShadowCascadesToView ? {
              view: this.positionTextureView!,
              width: this.context.canvas.width,
              height: this.context.canvas.height,
            } : undefined,
          );
        }
        if (shadowCasters) {
          pointShadowLights.forEach((light, slot) => {
            if (light) {
              this.pointShadows[slot].render(
                commandEncoder, shadowCasters, light.position, light.distance,
                timedFrame?.recordPointShadow(light.name || `Point light ${slot + 1}`),
              );
            }
          });
          if (spotShadowLight) {
            this.spotShadows?.render(
              commandEncoder, shadowCasters, spotShadowLight,
              timedFrame?.recordSpotShadow(spotShadowLight.name || 'Spot light'),
            );
          }
        }
        this.decalPass!.render(
          this.decalView!, this.depthTextureView!, commandEncoder,
          this.frameBindGroup.bindGroup, timedFrame?.recordPass('Decals'),
        );

        const valid = this.onIndirectFrame?.() ?? true;
        if (valid && this.indirect && !this.indirect.runtime.current()) this.clearIndirectLighting();
        const indirect = valid && !this.previewCheckerboard && !(this.mode === 'scene' && this.showShadowCascades)
          ? this.indirect : undefined;
        const baked = indirect && { variants: indirect.variants, group: indirect.runtime.render(commandEncoder,
          this.frameBindGroup.bindGroup, this.depthTextureView!, canvasTexture.width, canvasTexture.height) };
        this.combinePass!.render(
          this.screenTextureView!,
          commandEncoder,
          this.frameBindGroup.bindGroup,
          this.previewCheckerboard,
          this.mode === 'scene' && this.showShadowCascades,
          timedFrame?.recordPass('Deferred lighting'),
          needsCoatDecoder,
          this.environment?.binding,
          this.mode === 'camera' ? undefined : this.probeBinding?.lighting,
          baked,
        )

        const bloomView = this.bloomPass?.bloomTextureView

        const unlitBloom = this.unlitRenderPass!.render(
          this.screenTextureView!,
          bloomView!,
          false,
          this.depthTextureView!,
          commandEncoder,
          this.frameBindGroup.bindGroup,
          timedFrame?.recordPass('Unlit'),
        );

        const transparentBloom = this.transparentPass!.render(
          this.screenTextureView!,
          bloomView!,
          true,
          this.depthTextureView!,
          commandEncoder,
          this.frameBindGroup.bindGroup,
          timedFrame?.recordPass('Transparent'),
        );

        const hasBloomContributors = unlitBloom || transparentBloom;
        this.bloomPass?.render(
          canvasView, commandEncoder, hasBloomContributors, view, this.frameBindGroup.bindGroup,
          timestamp, this.playback, timedFrame,
        );
        if (outlineComponent) {
          this.outlinePass ??= new OutlinePass(createTexture(this.context));
          this.outlinePass.render(
            canvasView, this.frameBindGroup.bindGroup, outlineComponent, commandEncoder,
            timedFrame?.recordPassRange('Selection outline'),
          );
        }
      }

      // this.renderPass2D.render(
      //  canvasView, this.depthTextureView!, commandEncoder, this.frameBindGroup.bindGroup, this.scene2d,
      //);
      // this.transparentRenderPass2D.render(
      //  canvasView, this.depthTextureView!, commandEncoder, this.frameBindGroup.bindGroup, this.scene2d,
      //);

      if (timedFrame && timing) timing.resolve(commandEncoder, timedFrame);
      gpu.device.queue.submit([commandEncoder.finish()]);
      timing?.recordSubmission();
      if (timedFrame && timing) void timing.read(timedFrame);
    }
  }

  private invalidateLocalShadows() {
    for (const pass of this.pointShadows) pass.invalidate();
    this.spotShadows?.invalidate();
  }

  private updatePointShadowPool() {
    const depthPass = this.pointShadowDepthPass;
    if (!depthPass || this.pointShadows.length === this.pointShadowSlotCount) return;

    const removed = this.pointShadows.splice(this.pointShadowSlotCount);
    while (this.pointShadows.length < this.pointShadowSlotCount) {
      this.pointShadows.push(new PointShadowPass(depthPass));
    }
    this.combinePass?.setPointShadowViews(this.pointShadows.map((pass) => pass.view));
    for (const pass of removed) pass.destroy();
  }

  private assignPointShadowSlots(pointLights: readonly Light[], capture: boolean) {
    const passes = this.pointShadows;
    if (passes.length === 0) return this.pointShadowOwners;

    const eligible = pointLights.filter((light) => light.props.pointCastShadows);
    const previous = this.pointShadowOwners;
    // Keep each eligible owner in its slot so freeing a slot preserves other cached cubemaps.
    const slots = passes.map((_, index) => {
      const owner = previous[index];
      return owner && eligible.includes(owner) ? owner : undefined;
    });
    const waiting = eligible.filter((light) => !slots.includes(light));
    slots.forEach((owner, index) => {
      slots[index] = owner ?? waiting.shift();
      if (slots[index] !== previous[index]) {
        passes[index].invalidate();
      }
    });

    if (capture) return slots;
    if (slots.length !== previous.length || slots.some((owner, index) => owner !== previous[index])) {
      runInAction(() => { this.pointShadowOwners = slots; });
    }
    return slots;
  }

  private assignSpotShadowSlot(spotLights: readonly Light[], capture: boolean) {
    if (!this.spotShadows) return;

    const eligible = spotLights.filter((light) => {
      if (!light.props.spotCastShadows) return false;
      const length = vec4.length(light.directionToLight);
      return Number.isFinite(length) && length > 0;
    });
    const previous = this.spotShadowOwner;
    if (previous && eligible.includes(previous)) return previous;

    const owner = eligible[0];
    if (owner !== previous) {
      this.spotShadows.invalidate();
      if (!capture) runInAction(() => { this.spotShadowOwner = owner; });
    }
    return owner;
  }

  hasSpotShadowSlot(lightProps: LightPropsInterface): boolean {
    return this.spotShadowOwner?.runtime === lightProps;
  }

  hasPointShadowSlot(lightProps: LightPropsInterface): boolean {
    return this.pointShadowOwners.some((light) => light?.runtime === lightProps);
  }

  setFloorVisible(value: boolean) {
    if (this.floor) this.floor.enabled = value;
  }

  setFloorCastShadows(value: boolean) {
    for (const component of this.floor?.components ?? []) {
      if (isDrawableComponent(component)) {
        component.castShadows = value;
      }
    }
  }

  setOutlineMesh(node: RenderNodeInterface | null): void {
    this.outlineNode = node;
  }

  updateDirection(direction: Vec4) {
    if (this.mode === 'scene') this.camera.moveDirection = direction;
  }

  zoomOut() {
    if (this.mode !== 'scene') return;
    runInAction(() => {
      this.camera.offset += 1;
      this.camera.rotateX -= 1;
    })
  }

  zoomIn() {
    if (this.mode !== 'scene') return;
    runInAction(() => {
      this.camera.offset -= 1;
      this.camera.rotateX += 1;
    })
  }

  canvasResize(
    width: number,
    height: number,
    scaleX: number,
    scaleY: number,
    viewportWidth: number,
    viewportHeight: number,
  ) {
    this.scene2d.setCanvasDimensions(width, height, scaleX, scaleY, viewportWidth, viewportHeight)
  }

  toggleDebugView() {
    this.debugView = !this.debugView;
  }
}

export default Renderer;
