import { mat4, quat, type Quat } from 'wgpu-matrix';
import { cameraProperties } from '../Properties/Components';
import type { ValuesOf } from '../Properties/Schema';
import type RenderNode from './Drawables/SceneNodes/RenderNode';
import type { RenderNodeInterface } from './Types';
import type { CameraPose, RenderView } from './RenderView';

export type CameraSettings = ValuesOf<typeof cameraProperties>;
type ColorField = 'exposureEV' | 'whiteBalanceK' | 'tint';
type ColorPreview = Partial<Record<ColorField, readonly number[]>>;
type ClipSettings = Pick<CameraSettings, 'projection' | 'nearClip' | 'farClip'>;

const fields = cameraProperties.fields;

export function validClipRange({ projection, nearClip, farClip }: ClipSettings) {
  return validPlanes(projection, nearClip, farClip);
}

function validPlanes(projection: CameraSettings['projection'], nearClip: number, farClip: number) {
  return (projection === 'Orthographic' || nearClip >= 1e-20)
    && Math.fround(farClip) > Math.fround(nearClip) && farClip - nearClip >= 1e-20;
}

// Sparse overrides can become incompatible when an ancestor changes. Preserve
// both authored values and use a safe near plane while the conflict exists.
export function effectiveClips(settings: ClipSettings) {
  const { nearClip, farClip, projection } = settings;
  if (validClipRange(settings)) return { nearClip, farClip };
  if (projection === 'Orthographic') {
    return { nearClip: farClip - Math.max(1, Math.abs(farClip) * 1e-6), farClip };
  }
  if (farClip >= 2e-20) return { nearClip: Math.min(0.1, farClip / 2), farClip };
  return { nearClip: 0.1, farClip: 1000 };
}

export function worldRotation(node: RenderNodeInterface, result: Quat) {
  if (node.parentNode) {
    worldRotation(node.parentNode, result);
    quat.multiply(result, node.qRotate, result);
  } else quat.copy(node.qRotate, result);
}

export default class CameraRuntime implements CameraPose {
  readonly cameraToWorld = mat4.identity();
  private readonly rotation = quat.identity();
  private revision = -1;
  private colorPreview?: ColorPreview;
  private lastExposure = 0;
  private gain = 1;
  private readonly values: CameraSettings;
  private clips: ReturnType<typeof effectiveClips>;

  constructor(private readonly node: RenderNode, settings: CameraSettings) {
    this.values = { ...settings };
    this.clips = effectiveClips(settings);
  }

  // Detached render nodes can still be locally enabled while an in-flight frame holds this handle.
  private released = false;
  release() { this.released = true; }
  get active() { return !this.released && this.node.active; }
  get poseRevision() { return this.revision; }
  get colorPipeline() { return this.values.colorPipeline; }
  set colorPipeline(value: CameraSettings['colorPipeline']) {
    this.values.colorPipeline = fields.colorPipeline.codec.decode(value);
  }

  get exposureMode() { return this.values.exposureMode; }
  set exposureMode(value: CameraSettings['exposureMode']) {
    this.values.exposureMode = fields.exposureMode.codec.decode(value);
  }

  get toneMapping() { return this.values.toneMapping; }
  set toneMapping(value: CameraSettings['toneMapping']) {
    this.values.toneMapping = fields.toneMapping.codec.decode(value);
  }

  get exposureEV() { return this.values.exposureEV; }
  set exposureEV(value: number) { this.values.exposureEV = fields.exposureEV.codec.decode(value); }

  get whiteBalanceK() { return this.values.whiteBalanceK; }
  set whiteBalanceK(value: number) { this.values.whiteBalanceK = fields.whiteBalanceK.codec.decode(value); }
  get tint() { return this.values.tint; }
  set tint(value: number) { this.values.tint = fields.tint.codec.decode(value); }

  setColorPreview(values?: ColorPreview) {
    this.colorPreview = values;
  }

  private effective(key: ColorField) {
    const sample = this.colorPreview?.[key]?.[0];
    if (sample === undefined || !Number.isFinite(sample)) return this.values[key];
    const { min, max } = fields[key].codec;
    return Math.max(min, Math.min(max, sample));
  }

  private exposureGain() {
    const ev = this.effective('exposureEV');
    if (ev !== this.lastExposure) {
      this.lastExposure = ev;
      this.gain = Math.fround(2 ** ev);
    }
    return this.gain;
  }

  get projection() { return this.values.projection; }
  get fieldOfView() { return this.values.fieldOfView; }
  get orthographicSize() { return this.values.orthographicSize; }
  get nearClip() { return this.clips.nearClip; }
  get farClip() { return this.clips.farClip; }

  set projection(value: CameraSettings['projection']) {
    this.setPlanes(value, this.values.nearClip, this.values.farClip);
  }
  set fieldOfView(value: number) { this.values.fieldOfView = fields.fieldOfView.codec.decode(value); }
  set orthographicSize(value: number) { this.values.orthographicSize = fields.orthographicSize.codec.decode(value); }
  set nearClip(value: number) { this.setPlanes(this.projection, value, this.values.farClip); }
  set farClip(value: number) { this.setPlanes(this.projection, this.values.nearClip, value); }

  private setPlanes(projection: CameraSettings['projection'], near: number, far: number) {
    if (!fields.projection.codec.accepts(projection) || !fields.nearClip.codec.accepts(near)
      || !fields.farClip.codec.accepts(far) || !validPlanes(projection, near, far)) {
      throw new RangeError('Invalid camera clip range');
    }
    this.values.projection = projection;
    this.clips.nearClip = this.values.nearClip = near;
    this.clips.farClip = this.values.farClip = far;
  }

  // Validate coupled edits together so switching projection and planes is atomic.
  setLens({
    projection = this.projection, nearClip = this.values.nearClip, farClip = this.values.farClip,
    fieldOfView = this.fieldOfView, orthographicSize = this.orthographicSize,
  }: Partial<ClipSettings & Pick<CameraSettings, 'fieldOfView' | 'orthographicSize'>>) {
    fields.fieldOfView.codec.decode(fieldOfView);
    fields.orthographicSize.codec.decode(orthographicSize);
    this.setPlanes(projection, nearClip, farClip);
    this.values.fieldOfView = fieldOfView;
    this.values.orthographicSize = orthographicSize;
  }

  syncAuthored(patch: Partial<CameraSettings>) {
    Object.assign(this.values, patch);
    this.clips = effectiveClips(this.values);
  }

  // Only requested cameras evaluate their pose. Scale affects position, never the optical axes.
  prepareView(view: RenderView) {
    if (!this.active) return false;
    this.evaluateView(view);
    return true;
  }

  // Editor guides need the same optical pose and lens even for inactive placements.
  evaluateView(view: RenderView) {
    const revision = this.node.worldRevision;
    if (revision !== this.revision) {
      worldRotation(this.node, this.rotation);
      quat.normalize(this.rotation, this.rotation);
      mat4.fromQuat(this.rotation, this.cameraToWorld);
      const world = this.node.transform;
      this.cameraToWorld[12] = world[12];
      this.cameraToWorld[13] = world[13];
      this.cameraToWorld[14] = world[14];
      this.revision = revision;
    }
    if (this.colorPipeline === 'Linear HDR') {
      view.setPose(this, this.exposureGain(), this.toneMapping,
        this.effective('whiteBalanceK'), this.effective('tint'), this.exposureMode === 'Automatic');
    } else view.setPose(this, 0);
    view.lens.mode = this.projection;
    view.lens.verticalFov = this.fieldOfView;
    view.lens.orthographicSize = this.orthographicSize;
    view.lens.near = this.nearClip;
    view.lens.far = this.farClip;
  }
}
